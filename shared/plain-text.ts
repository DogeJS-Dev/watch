/**
 * Text that comes from a link is shown as plain text only. These helpers remove everything that could disguise
 * or reorder it (control, bidirectional and invisible characters) and the angle brackets of markup.
 * (Added for @dogejs/donate 0.1.0; the same rules as @dogejs/links' text.ts, which keeps its own copy.)
 */

// C0 and C1 controls, DEL, bidi marks and overrides, zero-width and joiner characters, word joiner, BOM,
// line and paragraph separators, interlinear annotation and object replacement.
const STRIP = /[\u0000-\u001F\u007F-\u009F\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFC]/g;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Number of Unicode code points (not UTF-16 units). */
export function codePoints(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

/** Single-line text: control and bidi characters removed, markup brackets removed, whitespace collapsed, trimmed. */
export function cleanLine(input: unknown): string {
  if (typeof input !== 'string') return '';
  let s = input.replace(/[\t\n\r\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]+/g, ' ');
  s = s.replace(STRIP, '').replace(LONE_SURROGATE, '').replace(/[<>]/g, '');
  try {
    s = s.normalize('NFC');
  } catch {
    /* keep as is */
  }
  return s.replace(/ {2,}/g, ' ').trim();
}

/** Cleans like cleanLine and cuts to at most `max` code points (for what a maker previews). */
export function cleanClip(input: unknown, max: number): string {
  const c = cleanLine(input);
  let out = '';
  let n = 0;
  for (const ch of c) {
    if (n >= max) break;
    out += ch;
    n++;
  }
  return out.trim();
}

/**
 * A field read from a link: null when it is not a string, absurdly long (refused, not clipped), or longer
 * than `max` once cleaned.
 */
export function linkText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  if (codePoints(v) > max * 4) return null;
  const c = cleanLine(v);
  if (codePoints(c) > max) return null;
  return c;
}
