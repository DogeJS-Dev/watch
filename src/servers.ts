import type { UrlCheck } from '../shared/servers.js';
export * from '../shared/servers.js';

export const MAX_SERVERS = 3;

/* ---- block explorer links ---- */

export const DEFAULT_EXPLORER = 'https://dogechain.com/';

/** A valid explorer setting: an https address, optionally with {txid} and {address} placeholders. */
export function validateExplorer(input: string): UrlCheck {
  const text = (input ?? '').trim();
  if (!text) return { ok: false, reason: 'Enter the address of a block explorer.' };
  if (text.length > 400) return { ok: false, reason: 'That address is too long.' };
  const probe = text.replace(/\{txid\}|\{address\}/g, 'x');
  let u: URL;
  try {
    u = new URL(probe);
  } catch {
    return { ok: false, reason: 'That is not a full web address. It should start with https://' };
  }
  if (u.protocol !== 'https:') return { ok: false, reason: 'Only https:// addresses work.' };
  if (u.username || u.password) return { ok: false, reason: 'Do not put a user name or password in the address.' };
  if (/\{[^}]*\}/.test(probe)) return { ok: false, reason: 'Only {txid} and {address} can be used in braces.' };
  return { ok: true, url: text };
}

/**
 * The link for a transaction or an address. With placeholders the template is filled in; a plain site address
 * ("https://dogechain.com/") gets /tx/<txid> or /address/<address> appended. Returns null when the setting is not usable.
 */
export function explorerLink(template: string, kind: 'tx' | 'address', value: string): string | null {
  const v = validateExplorer(template);
  if (!v.ok) return null;
  if (!/^[A-Za-z0-9]{20,70}$/.test(value)) return null;
  const t = v.url;
  const placeholder = kind === 'tx' ? '{txid}' : '{address}';
  if (t.includes('{txid}') || t.includes('{address}')) {
    if (!t.includes(placeholder)) return null;
    return t.split('{txid}').join(value).split('{address}').join(value);
  }
  return t.replace(/\/+$/, '') + '/' + (kind === 'tx' ? 'tx' : 'address') + '/' + value;
}
