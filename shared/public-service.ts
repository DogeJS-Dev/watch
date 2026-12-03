/**
 * The free public service (BlockCypher, cross-checked with Blockchair) for the Shop, Links and Watch
 * pages: one backend per page, one request budget per site (the free allowance is per IP address, so all
 * DogeJS pages and tabs share one count in localStorage), and the plain words shown around it.
 * Mainnet only: BlockCypher has no Dogecoin test network.
 */
import { BackendError, PublicServiceBackend, type BudgetStatus, type BudgetStore } from '@dogejs/backends/public';
import type { StorageLike } from './storage.js';

/** The URL the apps store for "the free public service". It is BlockCypher's own API root. */
export const PUBLIC_SERVICE_URL = 'https://api.blockcypher.com/v1/doge/main';
/** Every origin the free public service contacts (connection policies must allow both). */
export const PUBLIC_SERVICE_ORIGINS: readonly string[] = ['https://dogechain.com', 'https://sochain.com', 'https://api.blockcypher.com', 'https://api.blockchair.com'];
export const PUBLIC_SERVICE_LABEL = 'Free public services';
export const PUBLIC_SERVICE_PRIVACY = 'The service sees the addresses you look up.';
/** localStorage keys of the shared budgets. */
export const BUDGET_KEYS = { blockcypher: 'dogejs.free-service.blockcypher', blockchair: 'dogejs.free-service.blockchair', sochain: 'dogejs.free-service.sochain', dogechain: 'dogejs.free-service.dogechain' } as const;

export function isPublicService(url: string | undefined | null): boolean {
  return typeof url === 'string' && url.replace(/\/+$/, '') === PUBLIC_SERVICE_URL;
}

/** A BudgetStore over one localStorage key. Without storage the budget lives in memory only. */
export function budgetStore(storage: StorageLike | null, key: string): BudgetStore | undefined {
  if (!storage) return undefined;
  return {
    get: () => {
      try {
        return storage.getItem(key);
      } catch {
        return null;
      }
    },
    set: (v) => {
      try {
        storage.setItem(key, v);
      } catch {
        /* full or blocked */
      }
    },
  };
}

export interface PublicServiceTestHooks {
  /** Test builds only: other base URLs (a local fake), never used by the site build. */
  blockcypherUrl?: string;
  blockchairUrl?: string;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  now?: () => number;
}

/** Optional tuning for one page's backend (added for Shop 0.3; every field optional, defaults unchanged). */
export interface PublicServiceTuning {
  /** How long identical BlockCypher reads are answered from memory (ms). Default: the backend's 20000. */
  cacheMs?: number;
}

/** The backend for the free public service, with its budgets kept in `storage`. */
export function makePublicService(storage: StorageLike | null, hooks: PublicServiceTestHooks = {}, tuning: PublicServiceTuning = {}): PublicServiceBackend {
  const bcStore = budgetStore(storage, BUDGET_KEYS.blockcypher);
  const chStore = budgetStore(storage, BUDGET_KEYS.blockchair);
  // 0.4: outside tests the pool also has Dogechain.com and SoChain, asked first. These pages poll an address,
  // and Dogechain's limit is per minute (120), so it goes first; BlockCypher's 100 an hour is kept for last.
  const soStore = budgetStore(storage, BUDGET_KEYS.sochain);
  const dcStore = budgetStore(storage, BUDGET_KEYS.dogechain);
  const pool = hooks.fetch || hooks.blockcypherUrl
    ? {}
    : {
        dogechain: { timeoutMs: 12_000, ...(tuning.cacheMs !== undefined ? { cacheMs: tuning.cacheMs } : {}), ...(dcStore ? { budgetStore: dcStore } : {}) },
        sochain: { timeoutMs: 12_000, ...(tuning.cacheMs !== undefined ? { cacheMs: tuning.cacheMs } : {}), ...(soStore ? { budgetStore: soStore } : {}) },
        order: { reads: ['dogechain', 'sochain', 'blockcypher'] as const, utxos: ['sochain', 'blockcypher'] as const },
      };
  return new PublicServiceBackend({
    ...pool,
    blockcypher: { timeoutMs: 12_000, ...(tuning.cacheMs !== undefined ? { cacheMs: tuning.cacheMs } : {}), ...(bcStore ? { budgetStore: bcStore } : {}), ...(hooks.blockcypherUrl ? { baseUrl: hooks.blockcypherUrl } : {}), ...(hooks.fetch ? { fetch: hooks.fetch } : {}), ...(hooks.now ? { now: hooks.now } : {}) },
    blockchair: { timeoutMs: 8_000, ...(chStore ? { budgetStore: chStore } : {}), ...(hooks.blockchairUrl ? { baseUrl: hooks.blockchairUrl } : {}), ...(hooks.fetch ? { fetch: hooks.fetch } : {}), ...(hooks.now ? { now: hooks.now } : {}) },
    ...(hooks.now ? { now: hooks.now } : {}),
  });
}

/** "3:00 PM" in the reader's own clock format. */
export function clockTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  } catch {
    return new Date(ms).toISOString().slice(11, 16);
  }
}

/** The one sentence for a used-up budget. */
export function pausedText(retryAt: number | undefined, now = Date.now()): string {
  const at = retryAt !== undefined && Number.isFinite(retryAt) && retryAt > now ? retryAt : now + 60_000;
  const sameDay = new Date(at).toDateString() === new Date(now).toDateString();
  return `Paused to stay within the free service's limits. Resumes at ${clockTime(at)}${sameDay ? '' : ' tomorrow'}.`;
}

/** The RATE_LIMITED error inside `e`, if any. */
export function rateLimited(e: unknown): BackendError | undefined {
  return e instanceof BackendError && e.code === 'RATE_LIMITED' ? e : undefined;
}

/** "About 87 of 100 requests left this hour." (quiet line in server settings). */
export function budgetLine(status: BudgetStatus, now = Date.now()): string {
  const hour = status.windows.find((w) => w.label === 'hour');
  // Paused: a 429, or the hour or day allowance used up (the per-second one only makes requests wait).
  if (status.nextAt > now + 2000) return pausedText(status.nextAt, now);
  if (!hour) return '';
  return `${hour.remaining} of ${hour.max} free requests left this hour.`;
}
