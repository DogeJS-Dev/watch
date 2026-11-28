/** Server settings shared by the apps: the community list, the address check, and the same rows everywhere. */
export type Network = 'mainnet' | 'testnet';

export interface CommunityServer {
  url: string;
  operator: string;
  network: Network;
}

/**
 * Free, keyless Esplora-style indexers that a static page can call. Only offered, never chosen for you,
 * no uptime promised. Same list as the wallet's.
 */
export const COMMUNITY_SERVERS: readonly CommunityServer[] = [
  { url: 'https://doge-electrs-demo.qed.me', operator: 'QED', network: 'mainnet' },
  { url: 'https://doge-electrs-testnet-demo.qed.me', operator: 'QED', network: 'testnet' },
];

/** The words people see for a network. */
export function netLabel(n: Network | string): string {
  return n === 'testnet' || n === 'regtest' ? 'test network' : n === 'mainnet' ? 'main network' : 'another network';
}

export function communityFor(network: Network): CommunityServer[] {
  return COMMUNITY_SERVERS.filter((s) => s.network === network);
}

export type UrlCheck = { ok: true; url: string } | { ok: false; reason: string };
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** A server URL must be https (http only for localhost), with no credentials, query or fragment. */
export function validateServerUrl(input: string): UrlCheck {
  const text = (typeof input === 'string' ? input : '').trim();
  if (!text) return { ok: false, reason: 'Enter the address of your server.' };
  if (text.length > 2048) return { ok: false, reason: 'That address is too long.' };
  if (/[\u0000- \u007F-\u009F]/.test(text)) return { ok: false, reason: 'That is not a valid web address.' };
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return { ok: false, reason: 'That is not a full web address. It should start with https://' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, reason: 'Only https:// addresses work.' };
  if (u.protocol === 'http:' && !LOCAL_HOSTS.has(u.hostname)) return { ok: false, reason: 'Use https://. Plain http:// only works for localhost.' };
  if (u.username || u.password) return { ok: false, reason: 'Do not put a user name or password in the address.' };
  if (u.search || u.hash || text.includes('?') || text.includes('#')) return { ok: false, reason: 'The address must not contain ? or #.' };
  return { ok: true, url: u.href.replace(/\/+$/, '') };
}

/** Plain words for why a server could not be used. `code` is a backends error code when there is one. */
export function serverFailure(code: string | undefined, actualNetwork?: string, expected?: Network): string {
  if (code === 'WRONG_NETWORK') {
    const actual = netLabel(actualNetwork ?? '');
    const on = actual === 'another network' ? actual : 'the ' + actual;
    return expected ? `This server is on ${on}, but you need the ${netLabel(expected)}. Use a ${netLabel(expected)} server.` : `This server is on ${on}.`;
  }
  if (code === 'TIMEOUT') return 'No answer from this server.';
  if (code === 'RATE_LIMITED') return "Paused to stay within the free service's limits. Try again later.";
  if (code === 'BAD_RESPONSE') return 'This server answered, but not like a Dogecoin indexer.';
  return 'Could not reach this server. Check the address, and that the server allows requests from web pages.';
}
