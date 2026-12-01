// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { WatchApp } from '../src/app.js';
import { Store, type StorageLike } from '../src/store.js';
import { BUDGET_KEYS } from '../shared/public-service.js';
// @ts-expect-error plain JavaScript test helper without types
import { createFakePublic, fakePubkey, p2pkhAddressOfPubkey } from './vendor/fake-public.mjs';

const D = 100_000_000n;

function mem(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

const idle = (app: WatchApp) => vi.waitFor(() => expect((app as unknown as { busy: boolean }).busy).toBe(false));

function setup(opts: { addresses?: string[]; budget?: string; before?: (fake: ReturnType<typeof createFakePublic>) => void; prep?: (s: StorageLike) => void } = {}) {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
  const fake = createFakePublic();
  opts.before?.(fake);
  const storage = mem();
  opts.prep?.(storage);
  const store = new Store(storage);
  if (opts.addresses) store.saveList(opts.addresses.map((address, i) => ({ address, label: `a${i}`, addedAt: 1 })));
  const budget = mem();
  if (opts.budget) budget.setItem(BUDGET_KEYS.blockcypher, opts.budget);
  document.body.innerHTML = '<div id="root"></div>';
  const root = document.getElementById('root') as HTMLElement;
  const app = new WatchApp({
    root,
    store,
    fetchFn: async () => {
      throw new TypeError('offline');
    },
    publicHooks: { fetch: fake.fetch() },
    budgetStorage: budget,
  });
  return { app, fake, root, storage, budget };
}

describe('Watch first screen and failed reads (round AD3)', () => {
  it('the first screen is marked empty and has the same gear Advanced button as the other apps', async () => {
    const { root } = setup();
    await new Promise((r) => setTimeout(r, 10));
    expect(root.querySelector('.wa-app')?.classList.contains('is-empty')).toBe(true);
    const gear = root.querySelector('#wa-empty-more') as HTMLButtonElement;
    expect(gear.classList.contains('ap-gear')).toBe(true);
    expect(gear.textContent).toContain('Advanced');
    expect(gear.querySelector('svg')).not.toBeNull();
  });

  it('says "Could not update" (not "Updated") when every address failed, and the reason is said once', async () => {
    const addr = p2pkhAddressOfPubkey(fakePubkey('watch-ad3-fail'));
    const { app, root } = setup({ addresses: [addr], before: (f) => { f.fund(addr, D); f.state.tamper.wrongAddress = p2pkhAddressOfPubkey(fakePubkey('other')); } });
    await idle(app);
    const chip = root.querySelector('#wa-status') as HTMLElement;
    expect(chip.textContent).toBe('Could not update');
    expect(chip.classList.contains('is-warn')).toBe(true);
    expect(chip.classList.contains('is-ok')).toBe(false);
    expect(root.querySelector('.wa-app')?.classList.contains('is-empty')).toBe(false);
    expect(root.querySelectorAll('.ap-notice.is-warn').length).toBe(1);
    expect(root.querySelector('.wa-flag.is-err span')).toBeNull();
  });

  it('says "Updated" after a good read, and shows the address once when it has no name', async () => {
    const addr = p2pkhAddressOfPubkey(fakePubkey('watch-ad3-ok'));
    const { app, root, storage } = setup({ addresses: [addr], before: (f) => f.fund(addr, 5n * D, { height: f.state.height - 2 }) });
    await idle(app);
    expect((root.querySelector('#wa-status') as HTMLElement).textContent).toMatch(/^Updated /);
    // named in setup (a0): name and short address
    expect(root.querySelector('.wa-ac-addr')).not.toBeNull();
    storage.setItem('dogejs.watch.list', JSON.stringify([{ address: addr, label: '', addedAt: 1 }]));
    (app as unknown as { list: { address: string; label: string }[] }).list = [{ address: addr, label: '' }];
    (app as unknown as { renderAll(): void }).renderAll();
    expect(root.querySelector('.wa-ac-addr')).toBeNull();
    expect(root.querySelector('.wa-ac-name')?.textContent).toContain(addr.slice(0, 6));
  });

  it('shows the rate time in plain words on screen, not an ISO stamp', async () => {
    const addr = p2pkhAddressOfPubkey(fakePubkey('watch-ad3-rate'));
    const now = Date.now();
    const { app, root } = setup({
      addresses: [addr],
      before: (f) => f.fund(addr, 5n * D, { height: f.state.height - 2 }),
      prep: (st) => {
        st.setItem('dogejs.watch.config', JSON.stringify({ version: 1, servers: [], currency: 'USD', manualRates: {}, explorer: 'https://dogechain.com/', explorerTestnet: '', intervalSec: 300, theme: 'light', freeService: true }));
        st.setItem('dogejs.watch.rates', JSON.stringify({ USD: { priceE8: '8000000', fetchedAt: now, source: 'CoinGecko' } }));
      },
    });
    await idle(app);
    const line = (root.querySelector('#wa-total-fiat') as HTMLElement).textContent ?? '';
    expect(line).toContain('CoinGecko, ');
    expect(line).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  });
});
