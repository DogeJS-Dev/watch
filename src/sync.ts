import type { Network } from './addresses.js';
import { serverFailure } from './servers.js';
import { detectDisagreement, type Disagreement, type ServerReading } from './compare.js';
import { summarize, type AddressSummary, type RawTx } from './txs.js';
import { pausedText } from '../shared/public-service.js';

/** The part of a backend that Watch uses. EsploraBackend fits, and so does the demo source. */
export interface ChainSource {
  readonly name: string;
  getTipHeight(opts?: { signal?: AbortSignal }): Promise<number>;
  getAddressTransactions(address: string, opts?: { limit?: number; signal?: AbortSignal }): Promise<RawTx[]>;
  getNetwork?(opts?: { signal?: AbortSignal }): Promise<string>;
  getAddressUtxos?(address: string, opts?: { signal?: AbortSignal }): Promise<{ valueKoinu: bigint; status: { confirmed: boolean } }[]>;
  /** The free public service has an exact balance route (one request); used instead of the UTXO list as the anchor. */
  getAddressBalance?(address: string, opts?: { signal?: AbortSignal }): Promise<{ confirmedKoinu: bigint }>;
}

export const HISTORY_LIMIT = 500;

export interface ServerHandle {
  url: string;
  network: Network;
  source: ChainSource;
  /** Memo of the network check. Created on first use. */
  verified?: Promise<string | null>;
  /** Transactions read per address (default HISTORY_LIMIT). The free public service uses 50: one request. */
  historyLimit?: number;
}

export type ReadErrorKind = 'no-server' | 'timeout' | 'unreachable' | 'wrong-network' | 'bad-answer' | 'paused';

export interface ReadError {
  kind: ReadErrorKind;
  message: string;
  /** 'paused': when the free service's budget allows the next request (unix ms). */
  retryAt?: number;
}

export interface ReadResult {
  address: string;
  /** From the first server (in configured order) that answered. */
  summary?: AddressSummary;
  usedServer?: string;
  readings: ServerReading[];
  disagreement: Disagreement | null;
  /** Set only when NO server gave an answer. */
  error?: ReadError;
}

export function describeError(e: unknown): ReadError {
  const code = e && typeof e === 'object' ? (e as { code?: unknown }).code : undefined;
  if (code === 'TIMEOUT') return { kind: 'timeout', message: 'The server did not answer in time.' };
  if (code === 'RATE_LIMITED') {
    const at = (e as { retryAt?: unknown }).retryAt;
    return { kind: 'paused', message: pausedText(typeof at === 'number' ? at : undefined), ...(typeof at === 'number' ? { retryAt: at } : {}) };
  }
  if (code === 'WRONG_NETWORK') return { kind: 'wrong-network', message: 'The server is on a different Dogecoin network than your addresses.' };
  if (code === 'BAD_RESPONSE') return { kind: 'bad-answer', message: 'The server sent an answer that could not be read.' };
  return { kind: 'unreachable', message: 'Could not reach the server.' };
}

/** Returns null when the server serves `network`, else a reason. Run once per server and remembered. */
function ensureNetwork(h: ServerHandle): Promise<string | null> {
  h.verified ??= (async () => {
    if (!h.source.getNetwork) return 'This server cannot tell which network it serves.';
    try {
      const actual = await h.source.getNetwork();
      const same = actual === h.network || (h.network === 'testnet' && actual === 'regtest');
      return same ? null : `This server is on ${actual === 'unknown' ? 'another network' : actual}, but your list is ${h.network}.`;
    } catch (e) {
      h.verified = undefined; // try again next time: the server may just be down
      throw e;
    }
  })();
  return h.verified;
}

async function readOne(h: ServerHandle, address: string): Promise<{ reading: ServerReading; summary?: AddressSummary; err?: ReadError }> {
  try {
    const wrong = await ensureNetwork(h);
    if (wrong) return { reading: { server: h.url, ok: false, error: wrong }, err: { kind: 'wrong-network', message: wrong } };
    const limit = h.historyLimit ?? HISTORY_LIMIT;
    const txs = await h.source.getAddressTransactions(address, { limit });
    // After the history: the free service learns the tip from confirmation counts, so this is often free.
    const tip = await h.source.getTipHeight();
    let anchor: bigint | undefined;
    if (txs.length >= limit && h.source.getAddressBalance) {
      try {
        anchor = (await h.source.getAddressBalance(address)).confirmedKoinu;
      } catch {
        anchor = undefined;
      }
    } else if (txs.length >= limit && h.source.getAddressUtxos) {
      try {
        const utxos = await h.source.getAddressUtxos(address);
        anchor = utxos.filter((u) => u.status.confirmed).reduce((a, u) => a + u.valueKoinu, 0n);
      } catch {
        anchor = undefined;
      }
    }
    const summary = summarize(address, txs, { tipHeight: tip, limit, ...(anchor !== undefined ? { anchorConfirmedKoinu: anchor } : {}) });
    return {
      summary,
      reading: { server: h.url, ok: true, confirmedKoinu: summary.confirmedKoinu, pendingKoinu: summary.pendingKoinu, tipHeight: tip, txCount: summary.txCount },
    };
  } catch (e) {
    const err = describeError(e);
    return { reading: { server: h.url, ok: false, error: err.message }, err };
  }
}

/** Asks every server about one address (in parallel), keeps the first answer in configured order, and flags disagreement. */
export async function readAddress(servers: readonly ServerHandle[], address: string): Promise<ReadResult> {
  if (servers.length === 0) return { address, readings: [], disagreement: null, error: { kind: 'no-server', message: 'No server is set up.' } };
  const results = await Promise.all(servers.map(async (h) => ({ h, r: await readOne(h, address) })));
  const readings = results.map((x) => x.r.reading);
  const first = results.find((x) => x.r.summary);
  if (!first || !first.r.summary) {
    const err = results[0]?.r.err ?? { kind: 'unreachable' as const, message: 'Could not reach the server.' };
    return { address, readings, disagreement: null, error: err };
  }
  return { address, summary: first.r.summary, usedServer: first.h.url, readings, disagreement: detectDisagreement(readings) };
}

export type ServerCheck = { ok: true; network: Network } | { ok: false; reason: string };

/** Asks a server which network it serves (and its tip height, to prove it answers). Refuses a server that cannot say. */
export async function checkServer(source: ChainSource): Promise<ServerCheck> {
  if (!source.getNetwork) return { ok: false, reason: 'This server cannot tell which network it serves.' };
  try {
    const n = await source.getNetwork();
    await source.getTipHeight();
    if (n === 'mainnet') return { ok: true, network: 'mainnet' };
    if (n === 'testnet' || n === 'regtest') return { ok: true, network: 'testnet' };
    return { ok: false, reason: 'This does not look like a Dogecoin main network or test network server.' };
  } catch (e) {
    const err = describeError(e);
    if (err.kind === 'paused') return { ok: false, reason: err.message };
    return { ok: false, reason: serverFailure(err.kind === 'timeout' ? 'TIMEOUT' : err.kind === 'bad-answer' ? 'BAD_RESPONSE' : undefined) };
  }
}
