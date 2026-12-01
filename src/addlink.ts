/**
 * "Add from link": /watch/app/#add=<address>[,<address>...][&name=<label>]
 *
 * The part after # is never sent to the web server. Nothing is added until the visitor taps Add; this module only
 * reads and checks the link. Everything it returns is plain text for text nodes (the page never renders it as markup).
 */
import { addressNetwork, cleanLabel, MAX_ADDRESSES, type Network } from './addresses.js';
import { looksSecret } from './secrets.js';

/** At most this many addresses are read from one link. */
export const MAX_LINK_ADDRESSES = 10;
/** Longest fragment that is read at all (10 addresses, commas and a name fit easily). */
export const MAX_LINK_LENGTH = 1000;

export type LinkRowStatus = 'ok' | 'known' | 'invalid' | 'wrong-network' | 'duplicate';

export interface LinkRow {
  /** The address as given (trimmed, at most 60 characters, for display as text only). */
  address: string;
  /** The name it will get. */
  label: string;
  status: LinkRowStatus;
  /** One plain line for anything that is not "ok". */
  message: string;
  /** For "known": the name it already has in the list. */
  knownAs?: string;
}

export interface AddLink {
  rows: LinkRow[];
  /** Addresses that a tap on Add would add. */
  fresh: { address: string; label: string }[];
  /** More than MAX_LINK_ADDRESSES were given; the rest were not read. */
  capped: boolean;
  /** Something that looks like a key or recovery phrase: nothing from the link is read or shown. */
  secret: boolean;
  /** The list would go over MAX_ADDRESSES. */
  full: boolean;
  /** The plain line to show when nothing can be added (null when something can). */
  problem: string | null;
}

/** True when the URL fragment is an add link (`#add=...`). */
export function isAddLink(hash: string): boolean {
  return /^#add=/.test(hash ?? '');
}

function decode(s: string): string | null {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return null;
  }
}

/**
 * Reads `#add=A[,B...][&name=N]`. `existing` is the current list; `listNetwork` its network (null for an empty list:
 * then links add main network addresses only, the network of every Vault and wallet address people share).
 */
export function parseAddLink(hash: string, existing: readonly { address: string; label: string }[] = [], listNetwork: Network | null = null): AddLink {
  const out: AddLink = { rows: [], fresh: [], capped: false, secret: false, full: false, problem: null };
  const raw = String(hash ?? '').replace(/^#/, '');
  if (raw.length > MAX_LINK_LENGTH) {
    out.problem = 'This link is too long to be a Watch link. Nothing was added.';
    return out;
  }
  let addrPart = '';
  let namePart = '';
  for (const piece of raw.split('&')) {
    const eq = piece.indexOf('=');
    const key = eq < 0 ? piece : piece.slice(0, eq);
    const val = eq < 0 ? '' : piece.slice(eq + 1);
    if (key === 'add' && !addrPart) addrPart = val;
    else if (key === 'name' && !namePart) namePart = val;
  }
  const addrText = decode(addrPart);
  const nameText = decode(namePart);
  if (addrText === null || nameText === null) {
    out.problem = 'This link is damaged, so nothing was read from it.';
    return out;
  }
  // A key or recovery phrase in a link must never be shown, kept or used: refuse the whole link.
  const pieces = addrText.split(',').map((s) => s.trim()).filter(Boolean);
  if (looksSecret(addrText) || looksSecret(nameText) || pieces.some((p) => looksSecret(p)) || looksSecret(addrText.replace(/,/g, ' '))) {
    out.secret = true;
    out.problem = 'This link holds something that looks like a private key or recovery phrase, so nothing from it was read or kept. Only addresses belong in a Watch link.';
    return out;
  }
  if (pieces.length === 0) {
    out.problem = 'This link has no address in it.';
    return out;
  }
  const name = cleanLabel(nameText);
  const read = pieces.slice(0, MAX_LINK_ADDRESSES);
  out.capped = pieces.length > MAX_LINK_ADDRESSES;
  const reference: Network = listNetwork ?? 'mainnet';
  const known = new Map(existing.map((e) => [e.address, e.label]));
  const seen = new Set<string>();
  const valid = new Set(read.filter((p) => addressNetwork(p) === reference && !known.has(p))).size;
  let n = 0;
  for (const p of read) {
    const address = p.slice(0, 60);
    const net = addressNetwork(p);
    const row: LinkRow = { address, label: '', status: 'ok', message: '' };
    if (!net) {
      row.status = 'invalid';
      row.message = 'Not a Dogecoin address, so it was not read.';
    } else if (net !== reference) {
      row.status = 'wrong-network';
      row.message = reference === 'mainnet'
        ? 'This is a test network address. Links add real (main network) addresses only.'
        : 'This is a main network address, but your list is on the test network. A list holds one network.';
    } else if (known.has(p)) {
      row.status = 'known';
      row.knownAs = known.get(p) ?? '';
      row.message = row.knownAs ? `Already in your list as “${row.knownAs}”.` : 'Already in your list.';
    } else if (seen.has(p)) {
      row.status = 'duplicate';
      row.message = 'Given twice in this link.';
    } else {
      seen.add(p);
      n += 1;
      row.label = name && valid > 1 ? `${name.slice(0, 56)} ${n}` : name;
      out.fresh.push({ address: p, label: row.label });
    }
    out.rows.push(row);
  }
  if (existing.length + out.fresh.length > MAX_ADDRESSES) {
    out.full = true;
    out.fresh = [];
    out.problem = `Your list is full: it holds at most ${MAX_ADDRESSES} addresses. Remove one first.`;
    return out;
  }
  if (out.fresh.length === 0) {
    out.problem = out.rows.every((r) => r.status === 'known' || r.status === 'duplicate')
      ? (out.rows.length === 1 ? 'This address is already in your list. Nothing to add.' : 'These addresses are already in your list. Nothing to add.')
      : 'Nothing in this link can be added.';
  }
  return out;
}

/** The address split for display: the first and last 5 characters are emphasised, the middle is plain. */
export function addressParts(address: string): { head: string; middle: string; tail: string } {
  if (address.length <= 12) return { head: address, middle: '', tail: '' };
  return { head: address.slice(0, 5), middle: address.slice(5, -5), tail: address.slice(-5) };
}

/**
 * What a scanned QR code gives as an address: `dogecoin:D...?amount=...` and Watch add links are reduced to the
 * address; anything else is returned trimmed (the normal checks then say what is wrong with it).
 */
export function addressFromScan(raw: string): string {
  let t = String(raw ?? '').trim().slice(0, 1000);
  const hash = t.indexOf('#add=');
  if (hash >= 0) {
    const m = /^#add=([^&]*)/.exec(t.slice(hash));
    try {
      t = decodeURIComponent(m?.[1] ?? '').split(',')[0]!.trim();
    } catch {
      return '';
    }
  }
  return t.replace(/^dogecoin:(\/\/)?/i, '').split('?')[0]!.trim();
}
