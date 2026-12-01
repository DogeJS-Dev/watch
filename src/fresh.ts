/**
 * "New since you last looked": which received payments the visitor has not seen yet, and the refresh arithmetic shown
 * in Advanced. Pure functions; the page keeps the seen list in localStorage (dogejs.watch.seen).
 */
import type { Movement } from './txs.js';

/** What the device remembers: addresses whose history has been shown at least once, and received txids already seen. */
export interface Seen {
  addrs: string[];
  txids: string[];
}
export const MAX_SEEN_TXIDS = 3000;

export function sanitizeSeen(raw: unknown): Seen | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.addrs) || !Array.isArray(r.txids)) return null;
  const addrs = r.addrs.filter((a): a is string => typeof a === 'string' && /^[1-9A-HJ-NP-Za-km-z]{25,40}$/.test(a)).slice(0, 1000);
  const txids = r.txids.filter((t): t is string => typeof t === 'string' && /^[0-9a-f]{64}$/.test(t)).slice(-MAX_SEEN_TXIDS);
  return { addrs, txids };
}

/**
 * Splits received payments into new ones and the rest. An address shown for the first time is not "new": its whole history
 * is taken as seen (so adding an address never rings). `readAddrs`: the addresses read successfully this time. Returns the payments that are new and the updated seen record.
 */
export function findNew(seen: Seen, received: readonly Movement[], readAddrs: readonly string[]): { fresh: Movement[]; seen: Seen } {
  const known = new Set(seen.txids);
  const knownAddrs = new Set(seen.addrs);
  const fresh: Movement[] = [];
  const addTx: string[] = [];
  const addAddr = new Set<string>();
  for (const m of received) {
    if (m.direction !== 'received' || known.has(m.txid)) continue;
    if (!knownAddrs.has(m.address)) {
      addAddr.add(m.address);
      addTx.push(m.txid);
      known.add(m.txid);
      continue;
    }
    fresh.push(m);
  }
  for (const a of readAddrs) if (!knownAddrs.has(a)) addAddr.add(a);
  return { fresh, seen: { addrs: [...seen.addrs, ...[...addAddr].filter((a) => !knownAddrs.has(a))], txids: [...seen.txids, ...addTx].slice(-MAX_SEEN_TXIDS) } };
}

/** Marks txids as seen (after the visitor has had the page in front of them). */
export function markSeen(seen: Seen, txids: Iterable<string>): Seen {
  const s = new Set(seen.txids);
  const add = [...txids].filter((t) => !s.has(t));
  return add.length ? { addrs: seen.addrs, txids: [...seen.txids, ...add].slice(-MAX_SEEN_TXIDS) } : seen;
}

/** The free service's published allowance (BlockCypher, per IP): shown in the arithmetic line. */
export const FREE_PER_HOUR = 100;
export const FREE_PER_DAY = 1000;
/** Watch's own share of it when it refreshes by itself. */
export const WATCH_PER_HOUR = 60;

export interface RefreshPlan {
  /** Seconds between automatic refreshes actually used (0: only by hand). */
  sec: number;
  /** About how many requests one refresh makes (one per address, plus one for the network check now and then). */
  perRefresh: number;
  perHour: number;
  /** Slowed down from the chosen interval to stay within the free allowance. */
  slowed: boolean;
}

/** Seconds between refreshes: the chosen interval, or slower for the free service so Watch uses at most about 60 requests an hour. */
export function refreshPlan(addresses: number, chosenSec: number, usingFree: boolean): RefreshPlan {
  const perRefresh = Math.max(1, addresses) + 1;
  let sec = chosenSec;
  if (chosenSec > 0 && usingFree) sec = Math.max(chosenSec, 300, Math.ceil((3600 * perRefresh) / WATCH_PER_HOUR));
  const perHour = sec > 0 ? Math.ceil(3600 / sec) * perRefresh : 0;
  return { sec, perRefresh, perHour, slowed: sec > chosenSec && chosenSec > 0 };
}

const every = (sec: number): string => (sec % 60 === 0 ? (sec === 60 ? 'every minute' : `every ${sec / 60} minutes`) : `every ${Math.round(sec / 6) / 10} minutes`);

/** The arithmetic in one plain sentence, for the line under "Refresh". */
export function planText(addresses: number, p: RefreshPlan, usingFree: boolean): string {
  const n = Math.max(1, addresses);
  const per = `${n} address${n === 1 ? '' : 'es'}: about ${p.perRefresh} requests per refresh`;
  if (p.sec === 0) return `${per}, only when you press Refresh.`;
  const base = `${per}, ${every(p.sec)}${p.slowed ? ' (slowed down to fit)' : ''} = about ${p.perHour} an hour`;
  if (!usingFree) return `${base}, to your own server.`;
  return `${base}. The free service allows ${FREE_PER_HOUR} an hour and ${FREE_PER_DAY.toLocaleString('en-US')} a day for all DogeJS pages on this device; Watch keeps to about ${WATCH_PER_HOUR}.`;
}
