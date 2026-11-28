/** One server's answer for one address. */
export interface ServerReading {
  server: string;
  ok: boolean;
  confirmedKoinu?: bigint;
  pendingKoinu?: bigint;
  tipHeight?: number;
  txCount?: number;
  error?: string;
}

export interface Disagreement {
  /** Every successful reading, in configured order. */
  readings: ServerReading[];
  /** Highest minus lowest tip height among them. */
  tipSpread: number;
  /** True when the servers are on different block heights, so one may simply be behind. */
  maybeBehind: boolean;
}

/**
 * Two or more servers that both answered but report different CONFIRMED balances. Pending amounts are not
 * compared (each server sees a different mempool at any moment). Returns null when they agree or when fewer than
 * two answered.
 */
export function detectDisagreement(readings: readonly ServerReading[]): Disagreement | null {
  const ok = readings.filter((r) => r.ok && r.confirmedKoinu !== undefined);
  if (ok.length < 2) return null;
  const first = ok[0]?.confirmedKoinu;
  if (ok.every((r) => r.confirmedKoinu === first)) return null;
  const tips = ok.map((r) => r.tipHeight).filter((t): t is number => typeof t === 'number');
  const spread = tips.length >= 2 ? Math.max(...tips) - Math.min(...tips) : 0;
  return { readings: ok, tipSpread: spread, maybeBehind: spread > 0 };
}
