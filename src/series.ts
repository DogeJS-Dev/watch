import type { AddressSummary } from './txs.js';

export interface BalancePoint {
  /** ms */
  time: number;
  balance: bigint;
}

/** Confirmed running balances of a summary, oldest first. */
export function pointsOf(s: AddressSummary): BalancePoint[] {
  const pts: BalancePoint[] = [];
  for (const m of s.movements) if (m.confirmed && m.time !== undefined) pts.push({ time: m.time, balance: m.runningKoinu });
  return pts.reverse();
}

/**
 * The balance at the END of each of `buckets` equal time slices between `start` and `end`.
 * Points must be oldest first. Before the first point the balance is 0; a slice with no activity repeats
 * the balance before it. Integer koinu throughout.
 */
export function bucketSeries(points: readonly BalancePoint[], start: number, end: number, buckets: number): bigint[] {
  if (!(buckets >= 1) || !(end > start)) return [];
  const step = (end - start) / buckets;
  const out: bigint[] = [];
  let i = 0;
  let cur = 0n;
  for (let b = 0; b < buckets; b++) {
    const edge = b === buckets - 1 ? end : start + step * (b + 1);
    while (i < points.length && (points[i] as BalancePoint).time <= edge) {
      cur = (points[i] as BalancePoint).balance;
      i++;
    }
    out.push(cur);
  }
  return out;
}

/** Adds series of equal length (the portfolio total). Empty input gives an empty series. */
export function sumSeries(list: readonly (readonly bigint[])[]): bigint[] {
  const n = Math.max(0, ...list.map((l) => l.length));
  const out: bigint[] = new Array<bigint>(n).fill(0n);
  for (const l of list) for (let i = 0; i < l.length; i++) out[i] = (out[i] as bigint) + (l[i] as bigint);
  return out;
}

export interface SparkPaths {
  line: string;
  area: string;
  min: bigint;
  max: bigint;
}

/**
 * SVG path data for a sparkline inside a w x h box with `pad` around it. Only the drawing uses numbers;
 * the heights are computed from integer differences. A flat series is drawn as a flat line in the middle.
 */
export function sparkPaths(values: readonly bigint[], w: number, h: number, pad = 2): SparkPaths {
  if (values.length === 0) return { line: '', area: '', min: 0n, max: 0n };
  let min = values[0] as bigint;
  let max = min;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min;
  const inner = h - pad * 2;
  const pts = values.map((v, i) => {
    const x = values.length === 1 ? w / 2 : pad + ((w - pad * 2) * i) / (values.length - 1);
    const y = span === 0n ? h / 2 : pad + inner - (Number(((v - min) * 10000n) / span) / 10000) * inner;
    return [Math.round(x * 100) / 100, Math.round(y * 100) / 100] as const;
  });
  const line = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join(' ');
  const first = pts[0] as readonly [number, number];
  const last = pts[pts.length - 1] as readonly [number, number];
  const area = `${line} L${last[0]} ${h} L${first[0]} ${h} Z`;
  return { line, area, min, max };
}
