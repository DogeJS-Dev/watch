/**
 * Balance and history from raw transactions, in integer koinu.
 * A "movement" is what one transaction did to ONE watched address: outputs paying the address minus the
 * previous outputs of this address that the transaction spends.
 */

export interface RawOutput {
  valueKoinu: bigint;
  address?: string;
}
export interface RawInput {
  coinbase?: boolean;
  prevout?: { valueKoinu: bigint; address?: string };
}
export interface RawTx {
  txid: string;
  outputs: readonly RawOutput[];
  inputs?: readonly RawInput[];
  status: { confirmed: boolean; blockHeight?: number; blockTime?: number };
  feeKoinu?: bigint;
}

export type Direction = 'received' | 'sent' | 'self';

export interface Movement {
  txid: string;
  address: string;
  direction: Direction;
  /** Signed change of this address's balance, fee included. */
  deltaKoinu: bigint;
  /** Size of the transfer without the fee: |delta| minus the fee when this address paid it. */
  amountKoinu: bigint;
  /** Only when this address funded every input and the server reported the fee. */
  feeKoinu?: bigint;
  confirmed: boolean;
  blockHeight?: number;
  /** ms since epoch (block time). Undefined while pending. */
  time?: number;
  /** Confirmations at the tip used; 0 while pending. */
  confirmations: number;
  /** False when some inputs had no known previous output, so a spend may be missing. */
  exact: boolean;
  /** Balance of this address after this movement (confirmed ones: running confirmed balance; pending: confirmed plus pending so far). */
  runningKoinu: bigint;
}

export interface AddressSummary {
  address: string;
  confirmedKoinu: bigint;
  pendingKoinu: bigint;
  totalKoinu: bigint;
  /** Newest first; pending ones at the top. */
  movements: Movement[];
  /** ms of the newest confirmed movement, or of nothing. */
  lastActivity?: number;
  tipHeight?: number;
  /** False when the history was cut at the limit (the balance then comes from the anchor, if there was one). */
  complete: boolean;
  /** True when the confirmed balance came from outside the history (an unspent-output total). */
  anchored: boolean;
  /** Number of transactions read. */
  txCount: number;
}

export function movementOf(address: string, tx: RawTx, tipHeight: number | undefined): Omit<Movement, 'runningKoinu'> {
  let received = 0n;
  let spent = 0n;
  let externalOut = false;
  for (const o of tx.outputs) {
    if (o.address === address) received += o.valueKoinu;
    else if (o.address !== undefined || o.valueKoinu > 0n) externalOut = true;
  }
  let exact = true;
  let allOurs = tx.inputs !== undefined && tx.inputs.length > 0;
  if (!tx.inputs) exact = false;
  for (const i of tx.inputs ?? []) {
    if (i.coinbase) {
      allOurs = false;
      continue;
    }
    if (!i.prevout) {
      exact = false;
      allOurs = false;
      continue;
    }
    if (i.prevout.address === address) spent += i.prevout.valueKoinu;
    else allOurs = false;
  }
  const delta = received - spent;
  const funded = spent > 0n && allOurs;
  const fee = funded && tx.feeKoinu !== undefined ? tx.feeKoinu : undefined;
  let direction: Direction = delta > 0n ? 'received' : 'sent';
  if (spent > 0n && !externalOut && delta <= 0n) direction = 'self';
  const abs = delta < 0n ? -delta : delta;
  let amount = abs;
  if (direction === 'self') amount = received;
  else if (direction === 'sent' && fee !== undefined && abs >= fee) amount = abs - fee;
  const confirmed = tx.status.confirmed === true;
  const out: Omit<Movement, 'runningKoinu'> = {
    txid: tx.txid,
    address,
    direction,
    deltaKoinu: delta,
    amountKoinu: amount,
    confirmed,
    confirmations: confirmed && tipHeight !== undefined && tx.status.blockHeight !== undefined ? Math.max(1, tipHeight - tx.status.blockHeight + 1) : confirmed ? 1 : 0,
    exact,
  };
  if (fee !== undefined) out.feeKoinu = fee;
  if (confirmed && tx.status.blockHeight !== undefined) out.blockHeight = tx.status.blockHeight;
  if (confirmed && tx.status.blockTime !== undefined) out.time = tx.status.blockTime * 1000;
  return out;
}

export interface SummarizeOptions {
  tipHeight?: number;
  /** The most transactions that were asked for; getting this many means the history may be cut. */
  limit?: number;
  /** Confirmed balance known from elsewhere (sum of unspent outputs). Used only when the history is cut. */
  anchorConfirmedKoinu?: bigint;
}

/**
 * Totals and the movement list for one address. Transactions may arrive in any order (a server lists mempool
 * first, then newest confirmed first). Confirmed movements are ordered by block time, then height; ties keep the
 * server's order (later in the list = older).
 */
export function summarize(address: string, txs: readonly RawTx[], opts: SummarizeOptions = {}): AddressSummary {
  const seen = new Set<string>();
  const uniq: RawTx[] = [];
  for (const t of txs) if (!seen.has(t.txid)) (seen.add(t.txid), uniq.push(t));
  const moves = uniq.map((t, index) => ({ m: movementOf(address, t, opts.tipHeight), index }));
  const pending = moves.filter((x) => !x.m.confirmed);
  const confirmed = moves.filter((x) => x.m.confirmed);
  // oldest first
  confirmed.sort((a, b) => {
    const ta = a.m.time ?? 0;
    const tb = b.m.time ?? 0;
    if (ta !== tb) return ta - tb;
    const ha = a.m.blockHeight ?? 0;
    const hb = b.m.blockHeight ?? 0;
    if (ha !== hb) return ha - hb;
    return b.index - a.index;
  });
  const limit = opts.limit;
  const complete = limit === undefined ? true : uniq.length < limit;
  let confirmedSum = 0n;
  for (const x of confirmed) confirmedSum += x.m.deltaKoinu;
  let confirmedTotal = confirmedSum;
  let anchored = false;
  if (!complete && opts.anchorConfirmedKoinu !== undefined) {
    confirmedTotal = opts.anchorConfirmedKoinu;
    anchored = true;
  }
  // Running balances: from the oldest read transaction. When anchored, the newest confirmed one ends at the anchor.
  let run = anchored ? confirmedTotal - confirmedSum : 0n;
  const withRun: Movement[] = [];
  for (const x of confirmed) {
    run += x.m.deltaKoinu;
    withRun.push({ ...x.m, runningKoinu: run });
  }
  let pendingSum = 0n;
  const pendingMoves: Movement[] = [];
  // Pending ones in server order (newest first); the running value counts them from the oldest.
  const pendOldestFirst = [...pending].reverse();
  let prun = confirmedTotal;
  const tmp: Movement[] = [];
  for (const x of pendOldestFirst) {
    prun += x.m.deltaKoinu;
    pendingSum += x.m.deltaKoinu;
    tmp.push({ ...x.m, runningKoinu: prun });
  }
  pendingMoves.push(...tmp.reverse());
  const newestFirst = [...withRun].reverse();
  const out: AddressSummary = {
    address,
    confirmedKoinu: confirmedTotal,
    pendingKoinu: pendingSum,
    totalKoinu: confirmedTotal + pendingSum,
    movements: [...pendingMoves, ...newestFirst],
    complete,
    anchored,
    txCount: uniq.length,
  };
  const last = newestFirst.find((m) => m.time !== undefined);
  if (last?.time !== undefined) out.lastActivity = last.time;
  if (opts.tipHeight !== undefined) out.tipHeight = opts.tipHeight;
  return out;
}

export interface Totals {
  confirmedKoinu: bigint;
  pendingKoinu: bigint;
  totalKoinu: bigint;
}

export function totalOf(summaries: readonly (AddressSummary | undefined)[]): Totals {
  let c = 0n;
  let p = 0n;
  for (const s of summaries) {
    if (!s) continue;
    c += s.confirmedKoinu;
    p += s.pendingKoinu;
  }
  return { confirmedKoinu: c, pendingKoinu: p, totalKoinu: c + p };
}

/** A combined, newest-first list of movements across addresses (pending first). */
export function combinedActivity(summaries: readonly (AddressSummary | undefined)[]): Movement[] {
  const all: Movement[] = [];
  for (const s of summaries) if (s) all.push(...s.movements);
  return all.sort((a, b) => {
    if (a.confirmed !== b.confirmed) return a.confirmed ? 1 : -1;
    return (b.time ?? 0) - (a.time ?? 0);
  });
}
