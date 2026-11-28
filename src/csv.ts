import { formatScaled, type FiatCurrency } from './money.js';
import { koinuToFiat } from './money.js';
import type { Movement } from './txs.js';

/** One CSV text field: quoted when needed, quotes doubled, and a leading = + - @ tab or CR neutralised so a spreadsheet never runs it as a formula. */
export function csvField(value: string): string {
  let v = String(value);
  if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;
  return /[",\r\n]/.test(v) || v !== v.trim() ? '"' + v.replace(/"/g, '""') + '"' : v;
}

/** A number written as plain digits (never neutralised: it is not text). */
function num(koinu: bigint): string {
  return formatScaled(koinu, 8, 0);
}

export interface ExportSource {
  address: string;
  label: string;
  network: string;
  movements: readonly Movement[];
}

export interface ExportRate {
  currency: FiatCurrency;
  priceE8: bigint;
  /** Where the rate came from, e.g. "CoinGecko, fetched 2026-11-27T14:00:00Z" or "set by hand". */
  source: string;
}

export interface ExportOptions {
  /** Inclusive range in ms; either may be omitted. Pending movements are included when `to` is omitted or not before `now`. */
  from?: number;
  to?: number;
  now: number;
  /** Minutes east of UTC for the "local" column (for example 60 for CET). */
  tzOffsetMin: number;
  rate?: ExportRate;
}

export interface ExportRecord {
  source: ExportSource;
  m: Movement;
}

export function selectRecords(sources: readonly ExportSource[], o: Pick<ExportOptions, 'from' | 'to' | 'now'>): ExportRecord[] {
  const out: ExportRecord[] = [];
  for (const source of sources) {
    for (const m of source.movements) {
      if (m.time === undefined) {
        if (o.to === undefined || o.to >= o.now) out.push({ source, m });
        continue;
      }
      if (o.from !== undefined && m.time < o.from) continue;
      if (o.to !== undefined && m.time > o.to) continue;
      out.push({ source, m });
    }
  }
  // oldest first; pending last; same moment: by address then txid so the file is stable
  return out.sort((a, b) => {
    const ta = a.m.time ?? Number.MAX_SAFE_INTEGER;
    const tb = b.m.time ?? Number.MAX_SAFE_INTEGER;
    if (ta !== tb) return ta - tb;
    if (a.source.address !== b.source.address) return a.source.address < b.source.address ? -1 : 1;
    return a.m.txid < b.m.txid ? -1 : a.m.txid > b.m.txid ? 1 : 0;
  });
}

export function isoUtc(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** "2026-11-27 15:03:11 +01:00" for a time and the zone's offset in minutes east of UTC. */
export function isoLocal(ms: number, tzOffsetMin: number): string {
  const d = new Date(ms + tzOffsetMin * 60_000).toISOString();
  const sign = tzOffsetMin < 0 ? '-' : '+';
  const abs = Math.abs(tzOffsetMin);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${d.slice(0, 10)} ${d.slice(11, 19)} ${sign}${hh}:${mm}`;
}

export const DIRECTION_LABEL: Record<Movement['direction'], string> = { received: 'Received', sent: 'Sent', self: 'Sent to self' };

export function csvHeader(rate?: ExportRate): string[] {
  const h = [
    'Date and time UTC (ISO 8601)',
    'Date and time (local)',
    'Address',
    'Label',
    'Network',
    'Direction',
    'Amount (DOGE)',
    'Fee (DOGE)',
    'Net change of this address (DOGE)',
    'Balance after (DOGE)',
    'Confirmations',
    'Transaction id',
  ];
  if (rate) h.push(`Value of amount (${rate.currency} at export-time rate)`, `Rate used (${rate.currency} per DOGE)`, 'Rate source');
  return h;
}

export function csvRow(r: ExportRecord, o: Pick<ExportOptions, 'tzOffsetMin' | 'rate'>): string[] {
  const { m, source } = r;
  const row = [
    csvField(m.time !== undefined ? isoUtc(m.time) : ''),
    csvField(m.time !== undefined ? isoLocal(m.time, o.tzOffsetMin) : ''),
    csvField(source.address),
    csvField(source.label),
    csvField(source.network),
    csvField(DIRECTION_LABEL[m.direction]),
    num(m.amountKoinu),
    m.feeKoinu !== undefined ? num(m.feeKoinu) : '',
    num(m.deltaKoinu),
    num(m.runningKoinu),
    String(m.confirmations),
    csvField(m.txid),
  ];
  if (o.rate) {
    const cents = koinuToFiat(m.amountKoinu, o.rate.priceE8);
    row.push(formatScaled(cents, 2), formatScaled(o.rate.priceE8, 8, 2), csvField(o.rate.source));
  }
  return row;
}

/** The whole file: UTF-8 byte order mark (so Excel reads it right) and CRLF line ends. */
export function toCsv(sources: readonly ExportSource[], o: ExportOptions): string {
  const records = selectRecords(sources, o);
  const lines = [csvHeader(o.rate).map(csvField).join(','), ...records.map((r) => csvRow(r, o).join(','))];
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export function exportFileName(from: number | undefined, to: number | undefined, now: number): string {
  const d = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return `watch-transactions-${from !== undefined ? d(from) : 'start'}-to-${d(to ?? now)}.csv`;
}
