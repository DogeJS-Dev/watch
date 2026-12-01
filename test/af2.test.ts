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

function setup(opts: { now?: () => number; addresses?: string[]; budget?: string; before?: (fake: ReturnType<typeof createFakePublic>) => void; prep?: (s: StorageLike) => void } = {}) {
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
    publicHooks: { fetch: fake.fetch(), ...(opts.now ? { now: opts.now } : {}) },
    budgetStorage: budget,
  });
  return { app, fake, root, storage, budget };
}


describe('new payments and the refresh arithmetic (round AF2)', () => {
  it('pure: an address seen for the first time never counts as new; later payments do', async () => {
    const { findNew, markSeen } = await import('../src/fresh.js');
    const mv = (txid: string, address: string) => ({ txid, address, direction: 'received' as const, deltaKoinu: D, amountKoinu: D, confirmed: true, confirmations: 1, exact: true, runningKoinu: D });
    const a = 'D'.padEnd(34, 'a');
    const t = (n: number) => n.toString(16).padStart(64, '0');
    let r = findNew({ addrs: [], txids: [] }, [mv(t(1), a)], [a]);
    expect(r.fresh).toEqual([]);
    expect(r.seen.addrs).toEqual([a]);
    r = findNew(r.seen, [mv(t(1), a), mv(t(2), a)], [a]);
    expect(r.fresh.map((m) => m.txid)).toEqual([t(2)]);
    const s2 = markSeen(r.seen, [t(2)]);
    expect(findNew(s2, [mv(t(1), a), mv(t(2), a)], [a]).fresh).toEqual([]);
    // an address read with no payments yet is known: its first payment is new
    const b = 'D'.padEnd(34, 'b');
    const r2 = findNew(s2, [], [b]);
    expect(findNew(r2.seen, [mv(t(3), b)], [b]).fresh.map((m) => m.txid)).toEqual([t(3)]);
  });

  it('pure: refresh plan stays inside the free allowance and says the numbers', async () => {
    const { refreshPlan, planText } = await import('../src/fresh.js');
    expect(refreshPlan(3, 120, true)).toEqual({ sec: 300, perRefresh: 4, perHour: 48, slowed: true });
    expect(refreshPlan(3, 120, false)).toEqual({ sec: 120, perRefresh: 4, perHour: 120, slowed: false });
    expect(refreshPlan(30, 300, true).perHour).toBeLessThanOrEqual(62);
    expect(refreshPlan(2, 0, true).sec).toBe(0);
    expect(planText(3, refreshPlan(3, 120, true), true)).toBe('3 addresses: about 4 requests per refresh, every 5 minutes (slowed down to fit) = about 48 an hour. The free service allows 100 an hour and 1,000 a day for all DogeJS pages on this device; Watch keeps to about 60.');
    expect(planText(1, refreshPlan(1, 0, true), true)).toBe('1 address: about 2 requests per refresh, only when you press Refresh.');
  });

  it('marks a payment New after a refresh, not on the first visit, and Mark as seen clears it', async () => {
    const addr = p2pkhAddressOfPubkey(fakePubkey('watch-af2-new'));
    let clock = Date.now();
    const { app, root, fake, storage } = setup({ now: () => clock, addresses: [addr], before: (f) => f.fund(addr, 5n * D, { height: f.state.height - 2 }) });
    await idle(app);
    expect(root.querySelector('.wa-act.is-new')).toBeNull();
    expect(JSON.parse(storage.getItem('dogejs.watch.seen') ?? 'null').addrs).toEqual([addr]);
    fake.fund(addr, 2n * D, { height: fake.state.height - 1 });
    clock += 120_000; // past the free service's 20 s read cache
    await app.refresh(true);
    await idle(app);
    expect(root.querySelectorAll('.wa-act.is-new').length).toBe(1);
    expect((root.querySelector('#wa-new') as HTMLElement).textContent).toContain('+2.00 DOGE in 1 payment since you last looked');
    (root.querySelector('#wa-new-seen') as HTMLButtonElement).click();
    expect(root.querySelector('.wa-act.is-new')).toBeNull();
    expect(JSON.parse(storage.getItem('dogejs.watch.seen') ?? 'null').txids.length).toBe(2);
  });

  it('keeps old settings working: alerts default to off, a bad value falls back', async () => {
    const { sanitizeConfig } = await import('../src/config.js');
    expect(sanitizeConfig({ version: 1 }).alerts).toBe('off');
    expect(sanitizeConfig({ alerts: 'notify' }).alerts).toBe('notify');
    expect(sanitizeConfig({ alerts: 'loud' }).alerts).toBe('off');
  });
});
