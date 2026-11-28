import { addressNetwork } from '../shared/address.js';
import { looksSecret } from './secrets.js';

import type { Network } from '../shared/servers.js';
export type { Network };
export { addressNetwork };

export const MAX_ADDRESSES = 50;
export const MAX_LABEL = 60;

export interface ListItem {
  address: string;
  label: string;
  /** ms since epoch */
  addedAt: number;
}

export type LineStatus = 'ok' | 'invalid' | 'secret' | 'duplicate' | 'known' | 'wrong-network';

export interface ParsedLine {
  /** 1-based line number in the pasted text. */
  line: number;
  raw: string;
  address: string;
  label: string;
  network: Network | null;
  status: LineStatus;
  message: string;
}

export interface ParseResult {
  lines: ParsedLine[];
  /** Lines that would be added. */
  fresh: ParsedLine[];
  /** The network of the list after adding: the existing list's, else the first valid address's. Null when nothing is valid. */
  network: Network | null;
  /** True when valid addresses of both networks were given, or they clash with the existing list. */
  mixed: boolean;
  /** Something that looks like a private key or recovery phrase was pasted. Nothing else is read from such text. */
  hasSecret: boolean;
  /** True when at least one address would be added and nothing is wrong with the rest. */
  canAdd: boolean;
  tooMany: boolean;
}

export function cleanLabel(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^["']|["']$/g, '').trim().slice(0, MAX_LABEL);
}

/**
 * Reads pasted text: one address per line, optionally followed by a label (separated by a space, tab, comma or
 * semicolon). Blank lines and lines starting with # are skipped. Every line is checked; mixed networks are refused;
 * anything that looks like a secret makes the whole paste unusable.
 */
export function parseAddressList(text: string, existing: readonly { address: string }[] = [], existingNetwork: Network | null = null): ParseResult {
  const lines: ParsedLine[] = [];
  const rawLines = String(text ?? '').split(/\r?\n/);
  const known = new Set(existing.map((e) => e.address));
  const seen = new Set<string>();
  let hasSecret = looksSecret(rawLines.map((l) => l.trim()).filter(Boolean).join(' '));
  rawLines.forEach((rawLine, i) => {
    const raw = rawLine.trim();
    if (!raw || raw.startsWith('#')) return;
    const m = /^([^\s,;]+)[\s,;]*(.*)$/.exec(raw);
    const address = m ? (m[1] as string) : raw;
    const label = cleanLabel(m ? (m[2] as string) : '');
    const base = { line: i + 1, raw, address, label, network: null as Network | null };
    if (looksSecret(raw) || looksSecret(address)) {
      hasSecret = true;
      lines.push({ ...base, address: '', label: '', raw: '', status: 'secret', message: 'This looks like a private key or recovery phrase. It was not read.' });
      return;
    }
    const network = addressNetwork(address);
    if (!network) {
      lines.push({ ...base, status: 'invalid', message: 'Not a valid Dogecoin address.' });
      return;
    }
    if (known.has(address)) {
      lines.push({ ...base, network, status: 'known', message: 'Already in your list.' });
      return;
    }
    if (seen.has(address)) {
      lines.push({ ...base, network, status: 'duplicate', message: 'Listed twice here.' });
      return;
    }
    seen.add(address);
    lines.push({ ...base, network, status: 'ok', message: '' });
  });
  const valid = lines.filter((l) => l.status === 'ok');
  const reference: Network | null = existingNetwork ?? (valid[0]?.network ?? null);
  let mixed = false;
  for (const l of valid) {
    if (reference && l.network !== reference) {
      mixed = true;
      l.status = 'wrong-network';
      l.message = `This is a ${l.network} address, but this list is ${reference}. A list holds one network.`;
    }
  }
  const fresh = lines.filter((l) => l.status === 'ok');
  const tooMany = existing.length + fresh.length > MAX_ADDRESSES;
  const bad = lines.some((l) => l.status === 'invalid' || l.status === 'wrong-network');
  return { lines, fresh, network: reference, mixed, hasSecret, canAdd: fresh.length > 0 && !bad && !hasSecret && !tooMany, tooMany };
}

/* ---- list files ---- */

export const LIST_FORMAT = 'dogejs-watch-list';

export function exportListJson(items: readonly ListItem[], network: Network | null, now: number): string {
  return JSON.stringify(
    { format: LIST_FORMAT, version: 1, network, exportedAt: new Date(now).toISOString(), addresses: items.map((i) => ({ address: i.address, label: i.label })) },
    null,
    2,
  ) + '\n';
}

export type ImportResult = { ok: true; items: { address: string; label: string }[]; network: Network } | { ok: false; reason: string };

/** Reads a list file. Refuses anything that is not our format, mixed networks, secrets and oversize files. */
export function parseListJson(text: string, existing: readonly { address: string }[] = [], existingNetwork: Network | null = null): ImportResult {
  if (typeof text !== 'string' || text.length > 1_000_000) return { ok: false, reason: 'That file is too large to be a list.' };
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'That file is not a DogeJS Watch list (it is not valid JSON).' };
  }
  const o = v as { format?: unknown; version?: unknown; addresses?: unknown } | null;
  if (!o || typeof o !== 'object' || o.format !== LIST_FORMAT || o.version !== 1 || !Array.isArray(o.addresses)) {
    return { ok: false, reason: 'That file is not a DogeJS Watch list.' };
  }
  const lines: string[] = [];
  for (const a of o.addresses.slice(0, 1000)) {
    const r = a as { address?: unknown; label?: unknown } | null;
    if (!r || typeof r.address !== 'string') return { ok: false, reason: 'The list has an entry without an address.' };
    const label = typeof r.label === 'string' ? cleanLabel(r.label) : '';
    lines.push(r.address.trim() + (label ? ' ' + label : ''));
  }
  const p = parseAddressList(lines.join('\n'), existing, existingNetwork);
  if (p.hasSecret) return { ok: false, reason: 'The file contains something that looks like a private key or recovery phrase, so it was not read.' };
  if (p.mixed) return { ok: false, reason: 'The file mixes main network and test network addresses, or does not match your current list.' };
  const bad = p.lines.find((l) => l.status === 'invalid');
  if (bad) return { ok: false, reason: `Line ${bad.line}: ${bad.message}` };
  if (p.tooMany) return { ok: false, reason: `A list holds at most ${MAX_ADDRESSES} addresses.` };
  if (p.fresh.length === 0) return { ok: false, reason: 'Nothing new in that file: every address is already in your list.' };
  return { ok: true, items: p.fresh.map((l) => ({ address: l.address, label: l.label })), network: p.network as Network };
}

export type FirstStep =
  | { kind: 'empty' }
  | { kind: 'secret'; message: string }
  | { kind: 'add'; items: { address: string; label: string }[] }
  | { kind: 'hint'; message: string; bad: boolean };

/**
 * The first-run field: one box, "Paste a Dogecoin address". A complete valid address (or several) is added at once;
 * secrets are refused; anything else gets a calm hint, shown as an error only once it is long enough to be a whole address.
 */
export function firstAddressStep(text: string, existing: readonly { address: string }[] = [], existingNetwork: Network | null = null): FirstStep {
  const t = text.trim();
  if (!t) return { kind: 'empty' };
  const r = parseAddressList(t, existing, existingNetwork);
  if (r.hasSecret) return { kind: 'secret', message: 'That looks like a private key or recovery phrase, so it was cleared. Paste an address instead.' };
  if (r.canAdd && r.fresh.length > 0) return { kind: 'add', items: r.fresh.map((l) => ({ address: l.address, label: l.label })) };
  const bad = r.lines.find((l) => l.status !== 'ok');
  const long = t.length >= 30;
  if (bad && bad.status === 'invalid' && !long) return { kind: 'hint', message: 'Keep going: a Dogecoin address has 34 characters.', bad: false };
  return { kind: 'hint', message: bad ? bad.message : 'Paste a Dogecoin address.', bad: long };
}
