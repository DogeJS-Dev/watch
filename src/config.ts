import { isCurrency, isFiat, type Currency, type FiatCurrency } from './money.js';
import type { Network } from './addresses.js';
import { DEFAULT_EXPLORER, MAX_SERVERS, validateExplorer, validateServerUrl } from './servers.js';

export interface ServerEntry {
  url: string;
  network: Network;
}

export const INTERVALS = [0, 60, 120, 300, 600] as const;
export type IntervalSec = (typeof INTERVALS)[number];

export interface Config {
  version: 1;
  servers: ServerEntry[];
  currency: Currency;
  /** priceE8 as decimal strings, by currency. */
  manualRates: Partial<Record<FiatCurrency, string>>;
  /** Mainnet explorer link template (see explorerLink). */
  explorer: string;
  /** Optional testnet explorer template; empty means no links on testnet. */
  explorerTestnet: string;
  intervalSec: IntervalSec;
  theme: 'light' | 'dark';
  /**
   * Use the free public service (BlockCypher) for main network addresses when you have no main network
   * server of your own. On by default (Watch only reads); one tap turns it off.
   */
  freeService: boolean;
  /** New payments: only highlighted ('off'), with a short sound, or with sound and a browser notification. Optional field (0.4.0). */
  alerts: Alerts;
}
export const ALERTS = ['off', 'sound', 'notify'] as const;
export type Alerts = (typeof ALERTS)[number];

export const DEFAULT_CONFIG: Config = {
  version: 1,
  servers: [],
  currency: 'DOGE',
  manualRates: {},
  explorer: DEFAULT_EXPLORER,
  explorerTestnet: '',
  intervalSec: 120,
  theme: 'light',
  freeService: true,
  alerts: 'off',
};

/** Reads a stored value back into a valid Config, field by field. Anything wrong falls back to the default for that field. */
export function sanitizeConfig(raw: unknown): Config {
  const c: Config = { ...DEFAULT_CONFIG, servers: [], manualRates: {} };
  if (!raw || typeof raw !== 'object') return c;
  const r = raw as Record<string, unknown>;
  if (Array.isArray(r.servers)) {
    for (const s of r.servers) {
      const e = s as { url?: unknown; network?: unknown } | null;
      if (!e || typeof e.url !== 'string' || (e.network !== 'mainnet' && e.network !== 'testnet')) continue;
      const v = validateServerUrl(e.url);
      if (v.ok && !c.servers.some((x) => x.url === v.url) && c.servers.length < MAX_SERVERS) c.servers.push({ url: v.url, network: e.network });
    }
  }
  if (isCurrency(r.currency)) c.currency = r.currency;
  if (typeof r.explorer === 'string' && validateExplorer(r.explorer).ok) c.explorer = r.explorer.trim();
  if (typeof r.explorerTestnet === 'string' && (r.explorerTestnet === '' || validateExplorer(r.explorerTestnet).ok)) c.explorerTestnet = r.explorerTestnet.trim();
  if (typeof r.intervalSec === 'number' && (INTERVALS as readonly number[]).includes(r.intervalSec)) c.intervalSec = r.intervalSec as IntervalSec;
  if (r.theme === 'dark' || r.theme === 'light') c.theme = r.theme;
  if (r.freeService === false) c.freeService = false;
  if (typeof r.alerts === 'string' && (ALERTS as readonly string[]).includes(r.alerts)) c.alerts = r.alerts as Alerts;
  if (r.manualRates && typeof r.manualRates === 'object') {
    for (const [k, v] of Object.entries(r.manualRates as Record<string, unknown>)) {
      if (isFiat(k) && typeof v === 'string' && /^\d{1,18}$/.test(v) && BigInt(v) > 0n) c.manualRates[k] = v;
    }
  }
  return c;
}
