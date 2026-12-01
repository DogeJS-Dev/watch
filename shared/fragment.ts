/**
 * The "everything in the link" envelope used by DogeJS pages that carry their whole content in the URL
 * fragment (the part after `#`, which the browser never sends to a server):
 *
 *   <version>.<base64url of: JSON array as UTF-8, then a 4-byte CRC-32 of those bytes>
 *
 * The check bytes catch links that were cut short or garbled in a chat app. They are NOT a signature: anyone
 * can make or change such a link, so pages show the address in full and treat every field as untrusted text.
 * (Added for @dogejs/donate 0.1.0; the same layout as @dogejs/links' payment links, which keep their own copy.)
 */

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function toBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] as number;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | ((b ?? 0) >> 4)];
    if (b !== undefined) out += B64[((b & 15) << 2) | ((c ?? 0) >> 6)];
    if (c !== undefined) out += B64[c & 63];
  }
  return out;
}

/** Strict decoder: only the URL-safe alphabet, no padding, and the unused bits must be zero (one value, one spelling). */
export function fromBase64Url(s: string): Uint8Array | null {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) return null;
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const ch of s) {
    acc = (acc << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 255);
      acc &= (1 << bits) - 1;
    }
  }
  if (acc !== 0) return null;
  return Uint8Array.from(out);
}

let CRC_TABLE: Uint32Array | undefined;
export function crc32(bytes: Uint8Array): number {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 255] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Packs a JSON array into `<version>.<base64url(JSON + CRC-32)>`. */
export function packFragment(version: number, value: unknown[]): string {
  const body = new TextEncoder().encode(JSON.stringify(value));
  const sum = crc32(body);
  const all = new Uint8Array(body.length + 4);
  all.set(body);
  all.set([(sum >>> 24) & 255, (sum >>> 16) & 255, (sum >>> 8) & 255, sum & 255], body.length);
  return `${version}.${toBase64Url(all)}`;
}

export type UnpackFail = { ok: false; reason: 'empty' | 'too long' | 'malformed' | 'unknown version' | 'damaged' };
export type Unpacked = { ok: true; version: number; value: unknown[] } | UnpackFail;

/**
 * Reads what packFragment wrote. A leading "#" is ignored. Refuses (never throws) anything longer than
 * `maxLength`, another version, a bad checksum, text that is not UTF-8, or JSON that is not an array.
 */
export function unpackFragment(fragment: unknown, versions: readonly number[], maxLength: number): Unpacked {
  if (typeof fragment !== 'string') return { ok: false, reason: 'empty' };
  const f = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  if (!f) return { ok: false, reason: 'empty' };
  if (f.length > maxLength) return { ok: false, reason: 'too long' };
  const m = /^(\d{1,3})\.([A-Za-z0-9_-]+)$/.exec(f);
  if (!m) return { ok: false, reason: 'malformed' };
  const version = Number(m[1]);
  if (!versions.includes(version)) return { ok: false, reason: 'unknown version' };
  const bytes = fromBase64Url(m[2] as string);
  if (!bytes || bytes.length < 6) return { ok: false, reason: 'malformed' };
  const body = bytes.subarray(0, bytes.length - 4);
  const want = (((bytes[bytes.length - 4] as number) << 24) | ((bytes[bytes.length - 3] as number) << 16) | ((bytes[bytes.length - 2] as number) << 8) | (bytes[bytes.length - 1] as number)) >>> 0;
  if (crc32(body) !== want) return { ok: false, reason: 'damaged' };
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (!Array.isArray(value)) return { ok: false, reason: 'malformed' };
  return { ok: true, version, value };
}
