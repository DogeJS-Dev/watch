/**
 * Money in integers. DOGE amounts are bigint koinu (1 DOGE = 100_000_000 koinu), fiat amounts are bigint
 * minor units (cents), and a rate is the fiat price of ONE DOGE scaled by 1e8 ("price E8").
 * No floating point touches money anywhere in this package.
 */
import { isFiat, type FiatCurrency } from '../shared/rate.js';
export { FIAT_CURRENCIES, RATE_SCALE, isFiat, parsePriceE8, parseManualRate, type FiatCurrency } from '../shared/rate.js';

export const KOINU_PER_DOGE = 100_000_000n;

export type Currency = FiatCurrency | 'DOGE';

export const CURRENCY_LABEL: Record<Currency, string> = {
  USD: 'US dollar (USD)',
  CAD: 'Canadian dollar (CAD)',
  EUR: 'Euro (EUR)',
  GBP: 'British pound (GBP)',
  AUD: 'Australian dollar (AUD)',
  DOGE: 'DOGE only',
};
export const CURRENCY_SYMBOL: Record<FiatCurrency, string> = { USD: '$', CAD: 'CA$', EUR: '€', GBP: '£', AUD: 'A$' };

export function isCurrency(v: unknown): v is Currency {
  return v === 'DOGE' || isFiat(v);
}

/** Formats an integer scaled by 10^decimals, with at least `min` and at most `decimals` fraction digits. */
export function formatScaled(value: bigint, decimals: number, min = decimals): string {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = (abs / base).toString();
  let frac = (abs % base).toString().padStart(decimals, '0');
  while (frac.length > min && frac.endsWith('0')) frac = frac.slice(0, -1);
  return (neg ? '-' : '') + whole + (frac ? '.' + frac : '');
}

export function groupThousands(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** DOGE text for koinu, exact: grouped whole part, 2 to 8 decimals (trailing zeros beyond 2 trimmed). "1,234.5", never rounded. */
export function formatDoge(koinu: bigint, minDecimals = 2): string {
  const s = formatScaled(koinu, 8, minDecimals);
  const neg = s.startsWith('-');
  const [w, f] = (neg ? s.slice(1) : s).split('.') as [string, string | undefined];
  return (neg ? '-' : '') + groupThousands(w) + (f ? '.' + f : '');
}

/** "1,234.50" for 123450n minor units. */
export function formatMinor(minor: bigint, decimals = 2): string {
  const s = formatScaled(minor, decimals);
  const neg = s.startsWith('-');
  const [w, f] = (neg ? s.slice(1) : s).split('.') as [string, string | undefined];
  return (neg ? '-' : '') + groupThousands(w) + (f ? '.' + f : '');
}

export function formatFiat(minor: bigint, currency: FiatCurrency): string {
  const neg = minor < 0n;
  return (neg ? '-' : '') + CURRENCY_SYMBOL[currency] + formatMinor(neg ? -minor : minor, 2);
}

/** Koinu to fiat minor units (cents) at a rate, rounded half up (away from zero for negatives). */
export function koinuToFiat(koinu: bigint, priceE8: bigint): bigint {
  const neg = koinu < 0n;
  const k = neg ? -koinu : koinu;
  const den = 100_000_000_000_000n;
  const v = (k * priceE8 * 2n + den) / (den * 2n);
  return neg ? -v : v;
}
