// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { WatchApp } from '../src/app.js';
import { Store, type StorageLike } from '../src/store.js';
import { readAddress, describeError, sanitizeConfig, type ChainSource } from '../src/index.js';
import { BUDGET_KEYS, budgetLine, isPublicService, makePublicService, pausedText, PUBLIC_SERVICE_URL } from '../shared/public-service.js';
// @ts-expect-error plain JavaScript test helper without types
import { createFakePublic, fakePubkey, p2pkhAddressOfPubkey } from './vendor/fake-public.mjs';

const BC = 'https://api.blockcypher.com/v1/doge/main';
const D = 100_000_000n;

function mem(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

const idle = (app: WatchApp) => vi.waitFor(() => expect((app as unknown as { busy: boolean }).busy).toBe(false));

function setup(opts: { addresses?: string[]; budget?: string; before?: (fake: ReturnType<typeof createFakePublic>) => void } = {}) {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
  const fake = createFakePublic();
  opts.before?.(fake);
  const storage = mem();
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

describe('Watch with the free public service', () => {
  it('contacts nothing before an address is entered', async () => {
    const { fake, root } = setup();
    await new Promise((r) => setTimeout(r, 30));
    expect(fake.state.counts.blockcypher + fake.state.counts.blockchair).toBe(0);
    expect(root.querySelector('#wa-free-note')).toBeNull();
  });

  it('reads a main network address by default, says so in one line, and one tap turns it off', async () => {
    const addr = p2pkhAddressOfPubkey(fakePubkey('watch-1'));
    const { app, fake, root, storage } = setup({ addresses: [addr], before: (f) => f.fund(addr, 42n * D, { height: f.state.height - 2 }) });
    await idle(app);
    expect(fake.state.counts.blockcypher).toBeGreaterThan(0);
    expect(root.textContent).toContain('42.00');
    const note = root.querySelector('#wa-free-note') as HTMLElement;
    expect(note.textContent).toContain('Using the free public service (BlockCypher). The service sees the addresses you look up.');
    (root.querySelector('#wa-free-note-switch') as HTMLButtonElement).click();
    expect(JSON.parse(storage.getItem('dogejs.watch.config') as string).freeService).toBe(false);
    const before = fake.state.counts.blockcypher;
    await app.refresh(true);
    expect(fake.state.counts.blockcypher).toBe(before);
    expect(root.querySelector('#wa-free-note')).toBeNull();
  });

  it('a refresh of one address costs at most 3 requests, and refreshes are paced', async () => {
    const addr = p2pkhAddressOfPubkey(fakePubkey('watch-cost'));
    const { app, fake } = setup({ addresses: [addr] });
    fake.fund(addr, D);
    await vi.waitFor(() => expect(fake.state.counts.blockcypher).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 20));
    const first = fake.state.counts.blockcypher;
    // network check (GET /) + history; the tip comes from the confirmation counts
    expect(first).toBeLessThanOrEqual(3);
    expect((app as unknown as { intervalSec(): number }).intervalSec()).toBeGreaterThanOrEqual(300);
  });

  it('pauses with the plain sentence when the hourly budget is used up, and sends nothing', async () => {
    const now = Date.now();
    const used = JSON.stringify({ v: 1, t: Array.from({ length: 100 }, (_, k) => now - 1_000_000 + k) });
    const addr = p2pkhAddressOfPubkey(fakePubkey('watch-paused'));
    const { app, fake, root } = setup({ addresses: [addr], budget: used });
    await idle(app);
    await app.refresh(true);
    expect(fake.state.counts.blockcypher).toBe(0);
    expect(root.textContent).toMatch(/Paused to stay within the free service's limits\. Resumes at \d{1,2}:\d{2}/);
  });

  it('settings show the free row with the hourly budget; the test network says there is none', async () => {
    const addr = p2pkhAddressOfPubkey(fakePubkey('watch-settings'));
    const { app, root } = setup({ addresses: [addr] });
    await idle(app);
    app.openSettings(root);
    const row = document.getElementById('wa-s-free') as HTMLElement;
    expect(row.textContent).toContain('Free public service (BlockCypher)');
    expect(row.textContent).toContain('The service sees the addresses you look up.');
    expect(document.getElementById('wa-s-free-budget')?.textContent).toMatch(/^\d+ of 100 free requests left this hour\.$/);
    expect(document.getElementById('wa-s-free-state')?.textContent).toBe('In use');
    const t = setup({ addresses: ['nUCAGGgZEPN1QyknmQe1oAku817bQAFKFt'] });
    t.app.openSettings(t.root);
    expect(document.getElementById('wa-free-none')?.textContent).toContain('no free public service for the test network');
    expect(t.fake.state.counts.blockcypher).toBe(0);
  });
});

describe('reading through the free service', () => {
  it('reads 50 transactions in one request and anchors a longer history to the exact balance', async () => {
    const fake = createFakePublic();
    const addr = p2pkhAddressOfPubkey(fakePubkey('long'));
    for (let k = 0; k < 55; k++) fake.fund(addr, D, { height: fake.state.height - 100 + k });
    const source = makePublicService(null, { fetch: fake.fetch() }) as unknown as ChainSource;
    const r = await readAddress([{ url: PUBLIC_SERVICE_URL, network: 'mainnet', source, historyLimit: 50 }], addr);
    expect(r.summary?.confirmedKoinu).toBe(55n * D);
    expect(fake.state.log.filter((l: string) => l.includes('/full')).length).toBe(1);
    expect(fake.state.log.some((l: string) => l.includes('/balance'))).toBe(true);
  });

  it('words a used-up budget and keeps the retry time', () => {
    const e = describeError({ code: 'RATE_LIMITED', retryAt: Date.parse('2026-11-28T15:00:00') });
    expect(e.kind).toBe('paused');
    expect(e.retryAt).toBe(Date.parse('2026-11-28T15:00:00'));
    expect(e.message).toMatch(/^Paused to stay within the free service's limits\. Resumes at /);
  });

  it('config: on by default, off is remembered', () => {
    expect(sanitizeConfig({}).freeService).toBe(true);
    expect(sanitizeConfig({ freeService: false }).freeService).toBe(false);
    expect(sanitizeConfig({ freeService: 'no' }).freeService).toBe(true);
  });

  it('shared helpers', () => {
    expect(isPublicService(BC)).toBe(true);
    expect(isPublicService(BC + '/')).toBe(true);
    expect(isPublicService('https://example.com')).toBe(false);
    const now = Date.parse('2026-11-28T12:00:00');
    expect(pausedText(Date.parse('2026-11-28T15:00:00'), now)).toMatch(/Resumes at 3:00\s?PM\.$/);
    expect(pausedText(Date.parse('2026-11-29T01:00:00'), now)).toMatch(/tomorrow\.$/);
    expect(budgetLine({ windows: [{ label: 'hour', max: 100, used: 13, remaining: 87, nextAt: now }], nextAt: now }, now)).toBe('87 of 100 free requests left this hour.');
    expect(budgetLine({ windows: [{ label: 'hour', max: 100, used: 100, remaining: 0, nextAt: now + 600_000 }], nextAt: now + 600_000 }, now)).toMatch(/^Paused/);
  });
});
