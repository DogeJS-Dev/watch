import { isValidWif } from '@dogejs/core';

/** True when the text looks like a private key, extended key, hex key or recovery phrase. These must never stay in the page. */
export function looksSecret(value: string): boolean {
  const t = value.trim();
  if (!t) return false;
  const words = t.split(/\s+/);
  if (words.length >= 8 && words.every((w) => /^[a-z]{3,10}$/.test(w))) return true;
  if (/^(xprv|dgpv|tprv|kprv)[1-9A-HJ-NP-Za-km-z]{20,}$/.test(t)) return true;
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(t)) return true;
  try {
    if (isValidWif(t)) return true;
  } catch {
    /* not a key */
  }
  return false;
}
