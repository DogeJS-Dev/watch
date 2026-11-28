import { decodeAddress, detectAddressNetworks } from '@dogejs/core';

import type { Network } from './servers.js';

/** The network an address belongs to, or null when it is not a valid Dogecoin address. (Regtest shares testnet's prefixes.) */
export function addressNetwork(address: string): Network | null {
  const a = typeof address === 'string' ? address.trim() : '';
  if (!a || a.length > 40) return null;
  let names: string[] = [];
  try {
    names = detectAddressNetworks(a).map((n) => n.name);
    decodeAddress(a);
  } catch {
    return null;
  }
  if (names.includes('mainnet')) return 'mainnet';
  if (names.includes('testnet')) return 'testnet';
  return null;
}

/** True when `address` is valid and belongs to `network`. */
export function addressOnNetwork(address: string, network: Network): boolean {
  return addressNetwork(address) === network;
}

/** A plain hint for an address that is not valid yet. */
export function addressHint(v: string): string {
  if (/\s/.test(v)) return 'An address has no spaces. Paste just the address.';
  if (/^(bc1|0x|ltc|bnb)/i.test(v) || /^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(v)) return 'That is not a Dogecoin address. Dogecoin addresses start with D.';
  if (v.length < 34) return 'Not finished yet. A Dogecoin address has 34 characters and starts with D.';
  if (v.length > 34) return 'That is too long for a Dogecoin address. Check that you copied only the address.';
  if (!/^[D9A]/.test(v)) return 'Dogecoin addresses start with D. Check what you copied.';
  return 'One character looks wrong. Copy the address again from your wallet.';
}
