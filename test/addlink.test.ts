// @vitest-environment jsdom
/** Add from a link: /watch/app/#add=<address>[,...][&name=<label>] (round AH3). */
import { describe, expect, it, vi } from 'vitest';
import { encodeWif, generatePrivateKey, getPublicKey, mainnet, p2pkhAddress, testnet } from '@dogejs/core';
import { parseAddLink, isAddLink, addressParts, addressFromScan, MAX_LINK_ADDRESSES } from '../src/addlink.js';
import { WatchApp } from '../src/app.js';
import { Store, type StorageLike } from '../src/store.js';

const main = () => p2pkhAddress(getPublicKey(generatePrivateKey()), mainnet);
const test = () => p2pkhAddress(getPublicKey(generatePrivateKey()), testnet);
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

describe('parseAddLink (pure)', () => {
  it('one address with a name', () => {
    const a = main();
    expect(isAddLink(`#add=${a}&name=Paper%20vault`)).toBe(true);
    expect(isAddLink(`#a/${a}`)).toBe(false);
    const r = parseAddLink(`#add=${a}&name=Paper%20vault`);
    expect(r.fresh).toEqual([{ address: a, label: 'Paper vault' }]);
    expect(r.problem).toBeNull();
    expect(r.rows[0]!.status).toBe('ok');
  });
  it('several, comma-separated: numbered names, duplicates and known ones said calmly', () => {
    const [a, b, c] = [main(), main(), main()];
    const r = parseAddLink(`#add=${a},${b},%20${a},${c}&name=Savings`, [{ address: c, label: 'Old' }], 'mainnet');
    expect(r.fresh).toEqual([{ address: a, label: 'Savings 1' }, { address: b, label: 'Savings 2' }]);
    expect(r.rows.map((x) => x.status)).toEqual(['ok', 'ok', 'duplicate', 'known']);
    expect(r.rows[3]!.message).toBe('Already in your list as “Old”.');
  });
  it('already in the list: says so, nothing to add', () => {
    const a = main();
    const r = parseAddLink(`#add=${a}`, [{ address: a, label: '' }], 'mainnet');
    expect(r.fresh).toEqual([]);
    expect(r.problem).toBe('This address is already in your list. Nothing to add.');
  });
  it('invalid and wrong network are refused with a clear line', () => {
    const r = parseAddLink(`#add=hello,${test()}`);
    expect(r.rows.map((x) => x.status)).toEqual(['invalid', 'wrong-network']);
    expect(r.rows[1]!.message).toMatch(/test network address/);
    expect(r.fresh).toEqual([]);
    expect(r.problem).toBe('Nothing in this link can be added.');
    // a test network list takes test network addresses, and refuses main network ones
    const t = test();
    expect(parseAddLink(`#add=${t}`, [{ address: test(), label: '' }], 'testnet').fresh).toHaveLength(1);
    expect(parseAddLink(`#add=${main()}`, [{ address: t, label: '' }], 'testnet').rows[0]!.status).toBe('wrong-network');
  });
  it(`at most ${MAX_LINK_ADDRESSES} addresses are read`, () => {
    const many = Array.from({ length: 13 }, main);
    const r = parseAddLink('#add=' + many.join(','));
    expect(r.capped).toBe(true);
    expect(r.fresh).toHaveLength(10);
  });
  it('a key or recovery phrase in the link: nothing is read, nothing is shown', () => {
    const wif = encodeWif(generatePrivateKey(), { network: mainnet });
    for (const h of [`#add=${wif}`, `#add=${main()},${wif}`, `#add=${encodeURIComponent(PHRASE)}`, `#add=${main()}&name=${encodeURIComponent(PHRASE)}`, '#add=' + 'ab'.repeat(32)]) {
      const r = parseAddLink(h);
      expect(r.secret, h).toBe(true);
      expect(r.rows).toEqual([]);
      expect(r.fresh).toEqual([]);
    }
  });
  it('hostile names and broken encodings stay plain text', () => {
    const a = main();
    const r = parseAddLink(`#add=${a}&name=${encodeURIComponent('<img src=x onerror=alert(1)>\u0000‮' + 'x'.repeat(100))}`);
    expect(r.fresh[0]!.label.length).toBeLessThanOrEqual(60);
    expect(r.fresh[0]!.label).not.toMatch(/[\u0000-\u001f]/);
    expect(parseAddLink('#add=%E0%A4%A').problem).toBe('This link is damaged, so nothing was read from it.');
    expect(parseAddLink('#add=').problem).toBe('This link has no address in it.');
    expect(parseAddLink('#add=' + 'D'.repeat(2000)).problem).toMatch(/too long/);
  });
  it('a full list refuses', () => {
    const existing = Array.from({ length: 50 }, () => ({ address: main(), label: '' }));
    const r = parseAddLink(`#add=${main()}`, existing, 'mainnet');
    expect(r.full).toBe(true);
    expect(r.fresh).toEqual([]);
  });
  it('a scanned QR code gives the address (payment URI and Watch link too)', () => {
    const a = main();
    expect(addressFromScan(` ${a} `)).toBe(a);
    expect(addressFromScan(`dogecoin:${a}?amount=5&label=x`)).toBe(a);
    expect(addressFromScan(`DOGECOIN:${a}`)).toBe(a);
    expect(addressFromScan(`https://dogejs.com/watch/app/#add=${a}&name=Paper%20vault`)).toBe(a);
    expect(addressFromScan('#add=%E0%A4%A')).toBe('');
  });
  it('address parts for display', () => {
    const a = main();
    const p = addressParts(a);
    expect(p.head + p.middle + p.tail).toBe(a);
    expect(p.head).toHaveLength(5);
    expect(p.tail).toHaveLength(5);
  });
});

function mem(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

function boot(hash: string, list: { address: string; label: string }[] = []) {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
  history.replaceState(null, '', '/watch/app/' + hash);
  const storage = mem();
  const store = new Store(storage);
  if (list.length) store.saveList(list.map((l) => ({ ...l, addedAt: 1 })));
  document.body.innerHTML = '<div id="root"></div>';
  const root = document.getElementById('root') as HTMLElement;
  const fetchFn = vi.fn(async () => {
    throw new TypeError('offline');
  });
  const pubFetch = vi.fn(async () => {
    throw new TypeError('offline');
  });
  const app = new WatchApp({ root, store, fetchFn, publicHooks: { fetch: pubFetch as never }, budgetStorage: mem() });
  return { app, root, storage, store, pubFetch };
}

describe('the confirmation card (jsdom)', () => {
  it('shows the address in full, adds nothing and asks nothing before the tap; Add adds it and clears the address bar', async () => {
    const a = main();
    const { root, store, pubFetch } = boot(`#add=${a}&name=Paper%20vault`);
    const card = root.querySelector('#wa-link')!;
    expect(card.querySelector('#wa-link-h')!.textContent).toBe('Add this address to your watch list?');
    expect(card.querySelector('.wa-linkaddr')!.textContent).toBe(a);
    expect(card.querySelectorAll('.wa-linkaddr b')).toHaveLength(2);
    expect(card.textContent).toContain('Name: Paper vault');
    expect(store.loadList()).toEqual([]);
    expect(pubFetch).not.toHaveBeenCalled();
    expect(location.hash).toBe(`#add=${a}&name=Paper%20vault`);
    (root.querySelector('#wa-link-add') as HTMLButtonElement).click();
    expect(store.loadList().map((i) => [i.address, i.label])).toEqual([[a, 'Paper vault']]);
    expect(location.hash).toBe('');
    expect(root.querySelector('#wa-link')).toBeNull();
    await vi.waitFor(() => expect(pubFetch).toHaveBeenCalled());
  });
  it('Not now adds nothing and clears the address bar', () => {
    const a = main();
    const { root, store, pubFetch } = boot(`#add=${a}`);
    (root.querySelector('#wa-link-no') as HTMLButtonElement).click();
    expect(store.loadList()).toEqual([]);
    expect(location.hash).toBe('');
    expect(root.querySelector('#wa-link')).toBeNull();
    expect(pubFetch).not.toHaveBeenCalled();
  });
  it('already watched: says so with its name, offers only OK', () => {
    const a = main();
    const { root } = boot(`#add=${a}`, [{ address: a, label: 'Savings' }]);
    expect(root.querySelector('#wa-link-h')!.textContent).toBe('Nothing to add from this link');
    expect(root.querySelector('#wa-link')!.textContent).toContain('Already in your list as “Savings”.');
    expect(root.querySelector('#wa-link-add')).toBeNull();
    expect(root.querySelector('#wa-link-no')!.textContent).toBe('OK');
  });
  it('hostile input is rendered as text only', () => {
    const evil = '<img src=x onerror="window.__pwned=1">';
    const a = main();
    const { root } = boot(`#add=${encodeURIComponent(evil)},${a}&name=${encodeURIComponent('<b>x</b><script>window.__pwned=2</script>')}`);
    const card = root.querySelector('#wa-link')!;
    expect(card.querySelector('img, script')).toBeNull();
    expect(card.querySelectorAll('b').length).toBe(4); // only our own emphasis of first/last characters
    expect(card.textContent).toContain(evil.slice(0, 40));
    expect(card.textContent).toContain('Name: <b>x</b><script>');
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });
  it('a secret in the link is removed from the address bar at once and never shown', () => {
    const wif = encodeWif(generatePrivateKey(), { network: mainnet });
    const { root, store } = boot(`#add=${wif}`);
    expect(location.hash).toBe('');
    expect(root.textContent).not.toContain(wif);
    expect(root.querySelector('#wa-link-problem')!.textContent).toMatch(/private key or recovery phrase/);
    expect(store.loadList()).toEqual([]);
  });
  it('several addresses: Add 2', () => {
    const [a, b] = [main(), main()];
    const { root, store } = boot(`#add=${a},${b},nope`);
    expect(root.querySelector('#wa-link-h')!.textContent).toBe('Add these 2 addresses to your watch list?');
    expect(root.querySelector('#wa-link-add')!.textContent).toBe('Add 2');
    expect(root.querySelectorAll('.wa-linkrows li.is-bad')).toHaveLength(1);
    (root.querySelector('#wa-link-add') as HTMLButtonElement).click();
    expect(store.loadList().map((i) => i.address)).toEqual([a, b]);
  });
  it('a link opened while Watch is already open (hashchange) shows the card too', () => {
    const { root } = boot('');
    const a = main();
    history.replaceState(null, '', '/watch/app/#add=' + a);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(root.querySelector('#wa-link .wa-linkaddr')!.textContent).toBe(a);
  });
});
