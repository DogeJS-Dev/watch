/**
 * The trust badge next to a name that came from a link: a green "Verified" with the listed owner when the
 * page's address is on the public list, otherwise a "Why not verified?" link. Both open a small panel on
 * hover, keyboard focus or tap. Everything is added as text; links come from the checked list only.
 */
import { el } from './dom.js';
import { findVerified, loadVerified, ownerLabel, VERIFIED_REPO, type VerifiedEntry } from './verified.js';

let seq = 0;

function panel(trigger: HTMLElement, ...content: (Node | string)[]): HTMLElement {
  const id = `ap-trust-${++seq}`;
  const pop = el('span', { class: 'ap-pop', id, role: 'note' }, ...content);
  const host = el('span', { class: 'ap-trust' }, trigger, pop);
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-controls', id);
  const set = (open: boolean) => {
    host.classList.toggle('is-open', open);
    trigger.setAttribute('aria-expanded', String(open));
  };
  trigger.addEventListener('click', (e) => {
    e.preventDefault();
    set(!host.classList.contains('is-open'));
  });
  host.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Escape' && host.classList.contains('is-open')) {
      set(false);
      trigger.focus();
    }
  });
  document.addEventListener('click', (e) => {
    if (!host.contains(e.target as Node)) set(false);
  });
  return host;
}

const out = (href: string, text: string) => el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);

export interface TrustText {
  /** What the payer is doing here: "tip", "donation" or "payment". */
  act: string;
  /** Link to the "get verified" page, relative to this page. */
  howUrl: string;
}

export function unverifiedBadge(t: TrustText): HTMLElement {
  const trigger = el('button', { type: 'button', class: 'ap-why' }, 'Why not verified?');
  return panel(
    trigger,
    el('strong', { class: 'ap-pop-t' }, 'This page is safe to use'),
    el('span', {}, `Your ${t.act} goes straight to the Dogecoin address shown on this page. DogeJS never holds it and takes no fee.`),
    el('span', {}, 'Anyone can make a page like this with no account, so the name and words are the owner\'s own. "Verified" only means the owner has also put their address on our public list.'),
    el('span', {}, 'As with any payment, pay people you know or trust.'),
    el('a', { class: 'ap-pop-a', href: t.howUrl }, 'How to get verified'),
  );
}

export function verifiedBadge(e: VerifiedEntry, t: TrustText): HTMLElement {
  const who = ownerLabel(e.url);
  const trigger = el('button', { type: 'button', class: 'ap-verified' }, el('span', { class: 'ap-verified-ck', 'aria-hidden': 'true' }), 'Verified');
  const host = panel(
    trigger,
    el('strong', { class: 'ap-pop-t' }, `Verified: ${e.name}`),
    el('span', {}, `${who} has published this address as its own, and it is on the public DogeJS verified list. Checked on ${e.added}.`),
    el('span', {}, `Your ${t.act} goes straight to that address.`),
    el('span', { class: 'ap-pop-links' }, out(e.proof, 'See the proof'), out(`${VERIFIED_REPO}/blob/main/entries/${e.address}.json`, 'See the public list')),
  );
  host.classList.add('is-verified');
  host.append(' ', el('a', { class: 'ap-verified-who', href: e.url, target: '_blank', rel: 'noopener noreferrer' }, who));
  return host;
}

/**
 * A placeholder that fills in once the list has loaded: the green badge or the "Why not verified?" link.
 * `mainnet` false (a test page) shows nothing. `onResult` reports the entry, for callers that change other text.
 */
export function trustBadge(address: string, mainnet: boolean, t: TrustText & { listUrl: string }, onResult?: (e: VerifiedEntry | null) => void): HTMLElement {
  const slot = el('span', { class: 'ap-trust-slot' });
  if (!mainnet) return slot;
  void loadVerified(t.listUrl).then((list) => {
    const e = findVerified(list, address);
    slot.append(e ? verifiedBadge(e, t) : unverifiedBadge(t));
    onResult?.(e);
  });
  return slot;
}
