/**
 * The public "verified" list: Dogecoin addresses whose owners have shown in public that the address is theirs.
 * The list lives at https://github.com/DogeJS-Dev/verified (one small file per address, added by pull request).
 * Pages read the built list from GitHub, and fall back to the copy shipped with the website.
 *
 * Verified means only this: the website or profile in `url` has published the address as its own. A page is
 * matched by its ADDRESS, never by the name typed into the link, and the badge shows the listed owner.
 */
import { addressNetwork } from './address.js';

export interface VerifiedEntry {
  address: string;
  /** Name given in the list (shown in the badge's details, as text). */
  name: string;
  /** The owner's website or profile: who claimed the address. */
  url: string;
  /** The public page that shows the address. */
  proof: string;
  /** Date it was checked, YYYY-MM-DD. */
  added: string;
}

export const VERIFIED_REPO = 'https://github.com/DogeJS-Dev/verified';
export const VERIFIED_LIVE = 'https://raw.githubusercontent.com/DogeJS-Dev/verified/main/list.json';
/** How long to wait for GitHub before using the website's copy. */
export const VERIFIED_WAIT_MS = 4000;

/** Sites where many people have a page: the badge then shows the page too, e.g. "x.com/_dogejs". */
const SHARED_HOSTS = new Set(['x.com', 'twitter.com', 'github.com', 'youtube.com', 'twitch.tv', 'instagram.com', 'facebook.com', 'tiktok.com', 'reddit.com', 'linktr.ee', 'kick.com', 'patreon.com', 'medium.com', 'substack.com', 't.me', 'bsky.app', 'threads.net', 'linkedin.com', 'mydoge.com']);

function httpsUrl(v: unknown): URL | null {
  if (typeof v !== 'string' || v.length > 200 || /\s/.test(v)) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password ? u : null;
  } catch {
    return null;
  }
}

/** Reads a list.json value. Anything that is not exactly an entry is dropped, never repaired. */
export function parseVerifiedList(value: unknown): VerifiedEntry[] | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as { version?: unknown; entries?: unknown };
  if (v.version !== 1 || !Array.isArray(v.entries)) return null;
  const out: VerifiedEntry[] = [];
  const seen = new Set<string>();
  for (const e of v.entries as unknown[]) {
    if (!e || typeof e !== 'object') continue;
    const { address, name, url, proof, added } = e as Record<string, unknown>;
    if (typeof address !== 'string' || addressNetwork(address) !== 'mainnet' || seen.has(address)) continue;
    if (typeof name !== 'string' || name.length < 1 || name.length > 40 || /[\u0000-\u001f\u007f<>]/.test(name)) continue;
    if (!httpsUrl(url) || !httpsUrl(proof)) continue;
    if (typeof added !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(added)) continue;
    seen.add(address);
    out.push({ address, name, url: url as string, proof: proof as string, added });
  }
  return out;
}

export function findVerified(list: readonly VerifiedEntry[], address: string): VerifiedEntry | null {
  return list.find((e) => e.address === address) ?? null;
}

/** Who claimed the address, as short text: "dogejs.com", or "x.com/_dogejs" on a site many people share. */
export function ownerLabel(url: string): string {
  const u = httpsUrl(url);
  if (!u) return '';
  const host = u.hostname.replace(/^www\./, '');
  if (!SHARED_HOSTS.has(host)) return host;
  const first = u.pathname.split('/').filter(Boolean)[0];
  return first ? `${host}/${first}` : host;
}

type Fetch = (url: string, init?: { signal?: AbortSignal; cache?: RequestCache }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

async function fetchList(fetchFn: Fetch, url: string, waitMs: number): Promise<VerifiedEntry[] | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), waitMs);
  try {
    const r = await fetchFn(url, { signal: ctl.signal });
    if (!r.ok) return null;
    return parseVerifiedList(await r.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The verified list: GitHub's copy when it answers in time, else the website's copy, else an empty list.
 * Never throws. Nothing about the page or its address is sent: both requests fetch the same whole list.
 */
export async function loadVerified(siteCopyUrl: string, fetchFn: Fetch = (u, i) => fetch(u, i), waitMs = VERIFIED_WAIT_MS): Promise<VerifiedEntry[]> {
  const [live, site] = await Promise.all([fetchList(fetchFn, VERIFIED_LIVE, waitMs), fetchList(fetchFn, siteCopyUrl, waitMs)]);
  return live ?? site ?? [];
}
