import type { Network } from './addresses.js';
import type { ChainSource } from './sync.js';
import type { RawTx } from './txs.js';

/** Simulated testnet addresses for the demo. Nothing is read from any network. */
export const DEMO_NETWORK: Network = 'testnet';
export const DEMO_ITEMS = [
  { address: 'nUCAGGgZEPN1QyknmQe1oAku817bQAFKFt', label: 'Savings' },
  { address: 'nXaZmFn2DmMMkbheApBhnFDyvU72pPNEjZ', label: 'Everyday' },
  { address: 'naxyGEsVD9Li6DeVaDjPmKh4iw6UGnVk4a', label: 'Tip jar' },
] as const;
/** Demo rate: 1 DOGE = 0.08 USD, scaled by 1e8. */
export const DEMO_RATE_E8 = '8000000';
export const DEMO_RATE_SOURCE = 'Demo';
export const DEMO_TIP = 4_100_000;
const OTHER = 'ncBp5cK1nWZ5Z8vA1x6Rr9y3sQdWk3a1Tm';
const KOINU = 100_000_000n;
const BLOCK_MS = 60_000;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fakeTxid(rnd: () => number): string {
  let s = '';
  for (let i = 0; i < 8; i++) s += Math.floor(rnd() * 0xffffffff).toString(16).padStart(8, '0');
  return s;
}

interface Plan {
  seed: number;
  count: number;
  recvProb: number;
  recvLo: number;
  recvHi: number;
  sendLo: number;
  sendHi: number;
  /** Minutes since the newest confirmed transaction. */
  newestMin: number;
  pending?: number;
}

const PLANS: Record<string, Plan> = {
  [DEMO_ITEMS[0].address]: { seed: 11, count: 14, recvProb: 0.72, recvLo: 4000, recvHi: 52000, sendLo: 1500, sendHi: 20000, newestMin: 60 * 24 * 9 },
  [DEMO_ITEMS[1].address]: { seed: 23, count: 41, recvProb: 0.55, recvLo: 40, recvHi: 900, sendLo: 15, sendHi: 600, newestMin: 60 * 5 },
  [DEMO_ITEMS[2].address]: { seed: 37, count: 62, recvProb: 0.88, recvLo: 1, recvHi: 60, sendLo: 20, sendHi: 150, newestMin: 38, pending: 3 },
};

/** Builds one address's history from a seed. Newest first, like a server. Every number is integer koinu, and every fee equals inputs minus outputs. */
export function buildDemoHistory(address: string, now: number): RawTx[] {
  const plan = PLANS[address];
  if (!plan) return [];
  const rnd = mulberry32(plan.seed);
  const spanMs = 150 * 24 * 3_600_000;
  const newest = now - plan.newestMin * 60_000;
  // times: random sorted points between (now - span) and newest, the last one pinned to newest
  const times: number[] = [];
  for (let i = 0; i < plan.count - 1; i++) times.push(Math.floor(now - spanMs + rnd() * (newest - (now - spanMs))));
  times.sort((a, b) => a - b);
  times.push(newest);
  const txs: RawTx[] = [];
  let balance = 0n;
  const pick = (lo: number, hi: number): bigint => {
    const whole = BigInt(lo + Math.floor(rnd() * (hi - lo + 1)));
    const frac = rnd() < 0.5 ? 0n : BigInt(Math.floor(rnd() * 100)) * 1_000_000n;
    return whole * KOINU + frac;
  };
  for (let i = 0; i < times.length; i++) {
    const t = times[i] as number;
    const fee = 2_260_000n + BigInt(Math.floor(rnd() * 5)) * 100_000n;
    const status = { confirmed: true, blockHeight: DEMO_TIP - Math.floor((now - t) / BLOCK_MS), blockTime: Math.floor(t / 1000) };
    const txid = fakeTxid(rnd);
    const wantRecv = i === 0 || rnd() < plan.recvProb;
    let send = pick(plan.sendLo, plan.sendHi);
    if (!wantRecv && balance < send + fee + KOINU) send = balance > fee + 2n * KOINU ? (balance - fee) / 2n : 0n;
    if (wantRecv || send === 0n) {
      const v = pick(plan.recvLo, plan.recvHi);
      balance += v;
      txs.push({ txid, status, feeKoinu: fee, outputs: [{ address, valueKoinu: v }, { address: OTHER, valueKoinu: 5n * KOINU }], inputs: [{ prevout: { address: OTHER, valueKoinu: v + 5n * KOINU + fee } }] });
    } else {
      const change = balance > send + fee ? ((balance - send - fee) * BigInt(Math.floor(rnd() * 50))) / 100n : 0n;
      const spent = send + fee + change;
      balance -= send + fee;
      txs.push({ txid, status, feeKoinu: fee, inputs: [{ prevout: { address, valueKoinu: spent } }], outputs: [{ address: OTHER, valueKoinu: send }, ...(change > 0n ? [{ address, valueKoinu: change }] : [])] });
    }
  }
  if (plan.pending) {
    const v = BigInt(plan.pending) * KOINU + 25_000_000n;
    txs.push({ txid: fakeTxid(rnd), status: { confirmed: false }, feeKoinu: 2_260_000n, outputs: [{ address, valueKoinu: v }], inputs: [{ prevout: { address: OTHER, valueKoinu: v + 2_260_000n } }] });
  }
  // newest first, mempool first (like a real server)
  const pend = txs.filter((t) => !t.status.confirmed);
  const conf = txs.filter((t) => t.status.confirmed).reverse();
  return [...pend, ...conf];
}

/**
 * A simulated server. `behind` makes it a block late for one address: it has not yet seen that address's newest
 * confirmed transaction, so two simulated servers disagree (the page shows how that looks).
 */
export class DemoSource implements ChainSource {
  readonly name: string;
  private readonly data = new Map<string, RawTx[]>();
  constructor(now: number, name: string, private readonly behindAddress: string | null = null) {
    this.name = name;
    for (const i of DEMO_ITEMS) this.data.set(i.address, buildDemoHistory(i.address, now));
  }
  async getTipHeight(): Promise<number> {
    return this.behindAddress ? DEMO_TIP - 1 : DEMO_TIP;
  }
  async getNetwork(): Promise<string> {
    return 'testnet';
  }
  async getAddressTransactions(address: string, opts: { limit?: number } = {}): Promise<RawTx[]> {
    let txs = this.data.get(address) ?? [];
    if (this.behindAddress === address) {
      const firstConfirmed = txs.findIndex((t) => t.status.confirmed);
      txs = txs.filter((t, i) => t.status.confirmed && i !== firstConfirmed);
    }
    return txs.slice(0, opts.limit ?? 500).map((t) => ({ ...t }));
  }
}
