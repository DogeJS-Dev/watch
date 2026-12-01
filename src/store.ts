import { browserStorage as probeStorage, type StorageLike } from '../shared/storage.js';
export type { StorageLike };
/** The browser's localStorage, or null when it is blocked. */
export const browserStorage = (): StorageLike | null => probeStorage('dogejs.watch.probe');
import { addressNetwork, cleanLabel, MAX_ADDRESSES, type ListItem } from './addresses.js';
import { DEFAULT_CONFIG, sanitizeConfig, type Config } from './config.js';
import type { RateQuote } from './rate.js';
import { sanitizeSeen, type Seen } from './fresh.js';
import type { AddressSummary, Direction, Movement } from './txs.js';

export const K_CONFIG = 'dogejs.watch.config';
export const K_LIST = 'dogejs.watch.list';
export const K_CACHE = 'dogejs.watch.cache';
export const K_RATES = 'dogejs.watch.rates';
/** Received payments already seen on this device (for the "New" highlight). */
export const K_SEEN = 'dogejs.watch.seen';
export const ALL_KEYS = [K_CONFIG, K_LIST, K_CACHE, K_RATES, K_SEEN] as const;
/** Movements kept per address in the saved copy. */
export const CACHE_MOVEMENTS = 300;

export interface CacheEntry {
  summary: AddressSummary;
  /** ms when it was read from a server. */
  savedAt: number;
}

/* ---- summaries as JSON (bigint as decimal strings) ---- */

const big = (v: unknown): bigint | null => (typeof v === 'string' && /^-?\d{1,20}$/.test(v) ? BigInt(v) : null);

export function serializeSummary(s: AddressSummary): unknown {
  return {
    address: s.address,
    confirmed: s.confirmedKoinu.toString(),
    pending: s.pendingKoinu.toString(),
    complete: s.complete && s.movements.length <= CACHE_MOVEMENTS,
    anchored: s.anchored,
    txCount: s.txCount,
    tip: s.tipHeight,
    last: s.lastActivity,
    moves: s.movements.slice(0, CACHE_MOVEMENTS).map((m) => ({
      t: m.txid, d: m.direction, delta: m.deltaKoinu.toString(), a: m.amountKoinu.toString(), f: m.feeKoinu?.toString(),
      c: m.confirmed, h: m.blockHeight, ts: m.time, n: m.confirmations, x: m.exact, r: m.runningKoinu.toString(),
    })),
  };
}

export function deserializeSummary(v: unknown, address: string): AddressSummary | null {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || o.address !== address || !Array.isArray(o.moves)) return null;
  const confirmed = big(o.confirmed);
  const pending = big(o.pending);
  if (confirmed === null || pending === null) return null;
  const movements: Movement[] = [];
  for (const raw of o.moves) {
    const m = raw as Record<string, unknown>;
    const delta = big(m.delta);
    const amount = big(m.a);
    const run = big(m.r);
    if (!m || typeof m.t !== 'string' || !/^[0-9a-f]{64}$/.test(m.t) || delta === null || amount === null || run === null) return null;
    if (m.d !== 'received' && m.d !== 'sent' && m.d !== 'self') return null;
    const mv: Movement = {
      txid: m.t, address, direction: m.d as Direction, deltaKoinu: delta, amountKoinu: amount, confirmed: m.c === true,
      confirmations: typeof m.n === 'number' ? m.n : 0, exact: m.x !== false, runningKoinu: run,
    };
    if (m.f !== undefined) {
      const f = big(m.f);
      if (f === null) return null;
      mv.feeKoinu = f;
    }
    if (typeof m.h === 'number') mv.blockHeight = m.h;
    if (typeof m.ts === 'number') mv.time = m.ts;
    movements.push(mv);
  }
  const s: AddressSummary = {
    address, confirmedKoinu: confirmed, pendingKoinu: pending, totalKoinu: confirmed + pending, movements,
    complete: o.complete !== false, anchored: o.anchored === true, txCount: typeof o.txCount === 'number' ? o.txCount : movements.length,
  };
  if (typeof o.tip === 'number') s.tipHeight = o.tip;
  if (typeof o.last === 'number') s.lastActivity = o.last;
  return s;
}

/**
 * Everything this browser remembers. Every storage call is wrapped: when storage is missing, full or blocked
 * (private mode), the page keeps working from memory and `ok` turns false so the screen can say so.
 */
export class Store {
  ok = true;
  private mem = new Map<string, string>();
  constructor(private readonly storage: StorageLike | null) {
    if (!storage) this.ok = false;
  }

  private read(key: string): string | null {
    if (this.storage) {
      try {
        return this.storage.getItem(key);
      } catch {
        this.ok = false;
      }
    }
    return this.mem.get(key) ?? null;
  }
  private write(key: string, value: string): boolean {
    this.mem.set(key, value);
    if (!this.storage) return false;
    try {
      this.storage.setItem(key, value);
      return true;
    } catch {
      this.ok = false;
      return false;
    }
  }
  private parse(key: string): unknown {
    const t = this.read(key);
    if (t === null) return null;
    try {
      return JSON.parse(t);
    } catch {
      return null;
    }
  }

  loadConfig(): Config {
    return sanitizeConfig(this.parse(K_CONFIG) ?? DEFAULT_CONFIG);
  }
  saveConfig(c: Config): boolean {
    return this.write(K_CONFIG, JSON.stringify(c));
  }

  loadList(): ListItem[] {
    const v = this.parse(K_LIST);
    const out: ListItem[] = [];
    if (!Array.isArray(v)) return out;
    const seen = new Set<string>();
    for (const r of v) {
      const o = r as { address?: unknown; label?: unknown; addedAt?: unknown } | null;
      if (!o || typeof o.address !== 'string' || seen.has(o.address) || !addressNetwork(o.address)) continue;
      seen.add(o.address);
      out.push({ address: o.address, label: typeof o.label === 'string' ? cleanLabel(o.label) : '', addedAt: typeof o.addedAt === 'number' ? o.addedAt : 0 });
      if (out.length >= MAX_ADDRESSES) break;
    }
    // a stored list never mixes networks: keep the first one's
    const net = out[0] ? addressNetwork(out[0].address) : null;
    return out.filter((i) => addressNetwork(i.address) === net);
  }
  saveList(list: readonly ListItem[]): boolean {
    return this.write(K_LIST, JSON.stringify(list));
  }

  loadCache(addresses: readonly string[]): Map<string, CacheEntry> {
    const out = new Map<string, CacheEntry>();
    const v = this.parse(K_CACHE) as Record<string, { savedAt?: unknown; s?: unknown }> | null;
    if (!v || typeof v !== 'object') return out;
    for (const a of addresses) {
      const e = v[a];
      if (!e || typeof e.savedAt !== 'number') continue;
      const s = deserializeSummary(e.s, a);
      if (s) out.set(a, { summary: s, savedAt: e.savedAt });
    }
    return out;
  }
  saveCache(cache: ReadonlyMap<string, CacheEntry>): boolean {
    const o: Record<string, unknown> = {};
    for (const [a, e] of cache) o[a] = { savedAt: e.savedAt, s: serializeSummary(e.summary) };
    return this.write(K_CACHE, JSON.stringify(o));
  }

  loadRates(): Partial<Record<string, RateQuote>> {
    const v = this.parse(K_RATES);
    const out: Partial<Record<string, RateQuote>> = {};
    if (v && typeof v === 'object') {
      for (const [k, q] of Object.entries(v as Record<string, unknown>)) {
        const r = q as Partial<RateQuote> | null;
        if (r && typeof r.priceE8 === 'string' && /^\d{1,20}$/.test(r.priceE8) && typeof r.fetchedAt === 'number' && typeof r.source === 'string') out[k] = r as RateQuote;
      }
    }
    return out;
  }
  saveRates(rates: Partial<Record<string, RateQuote>>): boolean {
    return this.write(K_RATES, JSON.stringify(rates));
  }

  /** Removes everything this page stored. Returns true when nothing is left behind (also true when nothing could be stored in the first place). */
  /** null before the first visit with data: then everything shown is taken as seen. */
  loadSeen(): Seen | null {
    return sanitizeSeen(this.parse(K_SEEN));
  }
  saveSeen(s: Seen): boolean {
    return this.write(K_SEEN, JSON.stringify(s));
  }
  eraseAll(): boolean {
    for (const k of ALL_KEYS) this.mem.delete(k);
    if (!this.storage) return true;
    let ok = true;
    for (const k of ALL_KEYS) {
      try {
        this.storage.removeItem(k);
      } catch {
        ok = false;
        this.ok = false;
      }
    }
    return ok;
  }
}
