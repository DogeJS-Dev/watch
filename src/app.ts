import { EsploraBackend } from '@dogejs/backends/esplora';
import { addressNetwork, exportListJson, firstAddressStep, parseAddressList, parseListJson, type ListItem, type Network } from './addresses.js';
import { type Config, DEFAULT_CONFIG, INTERVALS, type IntervalSec } from './config.js';
import { exportFileName, selectRecords, toCsv, type ExportRate, type ExportSource, DIRECTION_LABEL } from './csv.js';
import { DEMO_ITEMS, DEMO_NETWORK, DEMO_RATE_E8, DemoSource } from './demo.js';
import { clear, copyWithFlash, downloadText, el, gearButton, makeModal, put } from './dom.js';
import { ago, confirmationsText, dayKey, dayLabel, hostOf, shorten } from './format.js';
import { CURRENCY_LABEL, CURRENCY_SYMBOL, FIAT_CURRENCIES, formatDoge, formatFiat, formatScaled, isFiat, koinuToFiat, type Currency } from './money.js';
import { qrSvg } from './qr.js';
import { RateFeed, type FetchFn } from './rate.js';
import { bucketSeries, pointsOf, sparkPaths, sumSeries } from './series.js';
import { COMMUNITY_SERVERS, DEFAULT_EXPLORER, MAX_SERVERS, explorerLink, netLabel, serverFailure, validateExplorer, validateServerUrl } from './servers.js';
import { renderCommunityRows } from '../shared/server-ui.js';
import { rateControls } from '../shared/rate-ui.js';
import { Store, type CacheEntry } from './store.js';
import { PUBLIC_SERVICE_URL, budgetLine, isPublicService, makePublicService, pausedText, type PublicServiceTestHooks } from '../shared/public-service.js';
import { publicServiceNotice, publicServiceRow } from '../shared/server-ui.js';
import { checkServer, readAddress, type ChainSource, type ReadError, type ReadResult, type ServerHandle } from './sync.js';
import { combinedActivity, totalOf, type AddressSummary, type Movement } from './txs.js';
import { findNew, markSeen, planText, refreshPlan, type Seen } from './fresh.js';
import { ALERTS, type Alerts } from './config.js';
import { addressFromScan, addressParts, isAddLink, parseAddLink, type AddLink } from './addlink.js';
import { looksSecret } from './secrets.js';

export interface AppDeps {
  root: HTMLElement;
  store: Store;
  fetchFn: FetchFn;
  now?: () => number;
  makeSource?: (url: string) => ChainSource;
  /** Tests: where the free public service is (a local fake) and its clock. */
  publicHooks?: PublicServiceTestHooks;
  /** Storage for the free service's request budget (shared by every DogeJS page). Default: localStorage. */
  budgetStorage?: import('../shared/storage.js').StorageLike | null;
  sleep?: (ms: number) => Promise<void>;
  onTheme?: (t: 'light' | 'dark') => void;
  /** Minutes east of UTC. Defaults to the browser's zone. */
  tzOffsetMin?: () => number;
}

interface AddrView {
  state: 'idle' | 'loading' | 'ok' | 'error';
  summary?: AddressSummary;
  /** ms the summary was read; undefined when it has never been read. */
  savedAt?: number;
  fromCache: boolean;
  error?: ReadError;
  result?: ReadResult;
}

type View = { kind: 'dash' } | { kind: 'addr'; address: string };
type Dir = 'all' | 'received' | 'sent';

const SPARK_DAYS = 90;
const SPARK_BUCKETS = 36;
const DAY = 86_400_000;

export class WatchApp {
  private cfg: Config;
  private list: ListItem[];
  private cache: Map<string, CacheEntry>;
  private results = new Map<string, AddrView>();
  private demo = false;
  private demoNow = 0;
  private demoHandles: ServerHandle[] = [];
  private view: View = { kind: 'dash' };
  private actFilter: Dir = 'all';
  private actShown = 12;
  private actFilterOpen = false;
  private dFilter = { dir: 'all' as Dir, from: '', to: '' };
  private dShown = 40;
  private busy = false;
  private lastRefresh = 0;
  private offline = false;
  private feed: RateFeed;
  private handleCache = new Map<string, ServerHandle>();
  private notice = '';
  private publicBackend: ReturnType<typeof makePublicService> | undefined;
  /** Set when the free service's budget is used up: no automatic refresh before then. */
  private pausedUntil = 0;
  /** Received payments seen on this device; null until the first read (then everything shown counts as seen). */
  private seen: Seen | null = null;
  /** Payments that arrived since the visitor last looked (highlighted as New for this visit). */
  private freshIds = new Set<string>();
  private freshSum = 0n;
  private firstRead = true;
  private unseenWhileHidden = 0;
  private readonly baseTitle = typeof document !== 'undefined' ? document.title : '';

  private readonly app: HTMLElement;
  private readonly bar: HTMLElement;
  private readonly notes: HTMLElement;
  private readonly body: HTMLElement;
  private readonly linkBox: HTMLElement;
  /** An add link waiting for the visitor's tap (nothing is added before that). */
  private pendingLink: AddLink | null = null;
  private readonly live: HTMLElement;
  private statusChip!: HTMLElement;
  private refreshBtn!: HTMLButtonElement;
  private readonly settings = makeModal('wa-settings', 'Advanced', true);
  private readonly addModal = makeModal('wa-add', 'Add addresses');
  private readonly exportModal = makeModal('wa-export', 'Export transactions');
  private readonly confirmModal = makeModal('wa-confirm', 'Are you sure?');
  private readonly scanModal = makeModal('wa-scan', 'Scan a QR code');
  private stopScan: (() => void) | null = null;
  private settingsRate?: () => void;

  constructor(private readonly deps: AppDeps) {
    this.cfg = deps.store.loadConfig();
    this.list = deps.store.loadList();
    this.cache = deps.store.loadCache(this.list.map((i) => i.address));
    this.feed = new RateFeed(deps.fetchFn, deps.now);
    this.feed.seed(deps.store.loadRates() as never);
    for (const [a, c] of this.cache) this.results.set(a, { state: 'idle', summary: c.summary, savedAt: c.savedAt, fromCache: true });

    this.app = el('div', { class: 'wa-app', 'data-theme': this.cfg.theme });
    this.bar = el('div', { class: 'wa-bar' });
    this.notes = el('div', { class: 'ap-notices' });
    this.body = el('div', { class: 'wa-body' });
    this.linkBox = el('div', { class: 'wa-linkbox' });
    this.live = el('p', { class: 'ap-offscreen', role: 'status', 'aria-live': 'polite' });
    put(this.app, this.bar, this.notes, this.linkBox, this.body, el('p', { class: 'wa-priv' }, 'Watch only reads public data. The service it asks learns which addresses you look up.'), this.live);
    deps.root.append(this.app, this.settings.dialog, this.addModal.dialog, this.exportModal.dialog, this.confirmModal.dialog, this.scanModal.dialog);
    this.scanModal.dialog.addEventListener('close', () => this.stopScan?.());
    deps.onTheme?.(this.cfg.theme);

    this.buildBar();
    window.addEventListener('hashchange', () => this.route());
    window.addEventListener('online', () => { this.offline = false; this.renderNotes(); void this.refresh(false); });
    window.addEventListener('offline', () => { this.offline = true; this.renderAll(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.unseenWhileHidden = 0;
        document.title = this.baseTitle;
        this.tick();
      } else this.commitSeen();
    });
    window.addEventListener('pagehide', () => this.commitSeen());
    this.seen = deps.store.loadSeen();
    window.setInterval(() => this.tick(), 20_000);
    this.offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    this.route(true);
    if (this.list.length) void this.refresh(false);
    void this.refreshRate();
  }

  /* ---------- small helpers ---------- */

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }
  private persist(): void {
    if (!this.demo) this.deps.store.saveConfig(this.cfg);
  }
  private network(): Network | null {
    if (this.demo) return DEMO_NETWORK;
    const first = this.list[0];
    return first ? addressNetwork(first.address) : null;
  }
  private items(): readonly { address: string; label: string }[] {
    return this.demo ? DEMO_ITEMS : this.list;
  }
  private labelOf(address: string): string {
    return this.items().find((i) => i.address === address)?.label || '';
  }
  private nameOf(address: string): string {
    return this.labelOf(address) || shorten(address, 6, 5);
  }
  private say(text: string): void {
    this.live.textContent = '';
    window.setTimeout(() => (this.live.textContent = text), 30);
  }
  private tz(): number {
    return this.deps.tzOffsetMin ? this.deps.tzOffsetMin() : -new Date().getTimezoneOffset();
  }
  private dateText(ms: number): string {
    return new Date(ms).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  private rateInfo(): { currency: Currency; priceE8: bigint; source: string } | null {
    if (this.demo) return { currency: 'USD', priceE8: BigInt(DEMO_RATE_E8), source: 'Simulated rate' };
    const c = this.cfg.currency;
    if (!isFiat(c)) return null;
    const manual = this.cfg.manualRates[c];
    if (manual) return { currency: c, priceE8: BigInt(manual), source: 'Rate set by hand' };
    const q = this.feed.get(c);
    if (!q) return null;
    return { currency: c, priceE8: BigInt(q.priceE8), source: `${q.source}, fetched ${new Date(q.fetchedAt).toISOString().replace(/\.\d{3}Z$/, 'Z')}` };
  }
  /** The rate's source for the screen: "CoinGecko, 14:05" (the exported file keeps the exact ISO time). */
  private rateLabel(): string {
    const r = this.rateInfo();
    if (!r) return '';
    const q = !this.demo && isFiat(this.cfg.currency) && !this.cfg.manualRates[this.cfg.currency] ? this.feed.get(this.cfg.currency) : null;
    if (!q) return r.source;
    const d = new Date(q.fetchedAt);
    const today = new Date(this.now()).toDateString() === d.toDateString();
    const when = today ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : this.dateText(q.fetchedAt);
    return `${q.source}, ${when}`;
  }
  private fiat(koinu: bigint): string {
    const r = this.rateInfo();
    if (!r || !isFiat(r.currency)) return '';
    return formatFiat(koinuToFiat(koinu, r.priceE8), r.currency);
  }
  private async refreshRate(): Promise<void> {
    if (this.demo || !isFiat(this.cfg.currency)) return;
    if (!this.feed.canRefresh()) return;
    if (await this.feed.refresh()) {
      this.deps.store.saveRates(this.feed.all());
      this.renderAll();
      this.settingsRate?.();
    }
  }

  /** The free public service is in use: a main network list, no main network server of yours, and not turned off. */
  private usingPublic(): boolean {
    return !this.demo && this.network() === 'mainnet' && this.cfg.freeService && !this.cfg.servers.some((s) => s.network === 'mainnet');
  }
  private publicSource(): ReturnType<typeof makePublicService> {
    if (!this.publicBackend) {
      let storage = this.deps.budgetStorage;
      if (storage === undefined) {
        try {
          storage = globalThis.localStorage ?? null;
        } catch {
          storage = null;
        }
      }
      this.publicBackend = makePublicService(storage, this.deps.publicHooks);
    }
    return this.publicBackend;
  }
  private publicHandle(): ServerHandle {
    const key = PUBLIC_SERVICE_URL + '|mainnet';
    let h = this.handleCache.get(key);
    if (!h) {
      h = { url: PUBLIC_SERVICE_URL, network: 'mainnet', source: this.publicSource() as unknown as ChainSource, historyLimit: 50 };
      this.handleCache.set(key, h);
    }
    return h;
  }
  /** Seconds between automatic refreshes: yours, or slower for the free service so it uses at most about 60 requests an hour. */
  private intervalSec(): number {
    return refreshPlan(this.list.length, this.cfg.intervalSec, this.usingPublic()).sec;
  }

  private handles(): ServerHandle[] {
    if (this.demo) return this.demoHandles;
    const net = this.network();
    if (!net) return [];
    if (this.usingPublic()) return [this.publicHandle()];
    return this.cfg.servers
      .filter((s) => s.network === net)
      .map((s) => {
        const key = s.url + '|' + s.network;
        let h = this.handleCache.get(key);
        if (!h) {
          h = { url: s.url, network: s.network, source: this.makeSource(s.url), ...(isPublicService(s.url) ? { historyLimit: 50 } : {}) };
          this.handleCache.set(key, h);
        }
        return h;
      });
  }
  private makeSource(url: string): ChainSource {
    if (isPublicService(url)) return this.publicSource() as unknown as ChainSource;
    return this.deps.makeSource ? this.deps.makeSource(url) : (new EsploraBackend({ baseUrl: url, timeoutMs: 12_000 }) as unknown as ChainSource);
  }

  /* ---------- refresh ---------- */

  private tick(): void {
    // Hidden tabs wait, unless the visitor asked for notifications (then the check carries on in the background).
    if (this.demo || this.busy || (document.visibilityState !== 'visible' && this.cfg.alerts !== 'notify')) return;
    const s = this.intervalSec();
    if (this.pausedUntil > this.now()) return;
    if (s > 0 && this.list.length && this.now() - this.lastRefresh >= s * 1000) void this.refresh(false);
  }

  async refresh(manual: boolean): Promise<void> {
    if (this.busy) return;
    const items = [...this.items()];
    if (items.length === 0) return;
    this.offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (this.offline && !this.demo) {
      this.renderAll();
      if (manual) this.say('You are offline.');
      return;
    }
    this.busy = true;
    this.updateBar();
    const handles = this.handles();
    for (const it of items) {
      const v = this.results.get(it.address);
      this.results.set(it.address, { ...(v ?? { fromCache: false }), state: 'loading', fromCache: v?.fromCache ?? false });
    }
    this.renderBody();
    if (this.demo) await (this.deps.sleep ? this.deps.sleep(450) : new Promise((r) => window.setTimeout(r, 450)));
    const queue = [...items];
    const worker = async () => {
      for (let it = queue.shift(); it; it = queue.shift()) {
        const r = await readAddress(handles, it.address);
        const at = this.now();
        if (r.summary) {
          this.results.set(it.address, { state: 'ok', summary: r.summary, savedAt: at, fromCache: false, result: r });
          if (!this.demo) this.cache.set(it.address, { summary: r.summary, savedAt: at });
        } else {
          const old = this.results.get(it.address);
          const keep = old?.summary ? { summary: old.summary } : {};
          this.results.set(it.address, { state: 'error', ...keep, ...(old?.savedAt !== undefined ? { savedAt: old.savedAt } : {}), fromCache: true, ...(r.error ? { error: r.error } : {}), result: r });
        }
        this.renderBody();
      }
    };
    await Promise.all(this.usingPublic() ? [worker()] : [worker(), worker(), worker()]);
    const paused = [...this.results.values()].map((v) => v.error).find((e) => e?.kind === 'paused');
    this.pausedUntil = paused?.retryAt ?? 0;
    if (!this.demo) this.deps.store.saveCache(this.cache);
    if (!this.demo) this.noteNew();
    this.lastRefresh = this.now();
    this.busy = false;
    this.updateBar();
    this.renderAll();
    if (manual) this.say('Updated.');
    void this.refreshRate();
  }

  /* ---------- new payments ---------- */

  /** After a refresh: finds received payments not seen before, highlights them, and (from the second read of a visit) alerts. */
  private noteNew(): void {
    const read = [...this.results.entries()].filter(([, v]) => v.state === 'ok' && v.summary).map(([a]) => a);
    if (!read.length) return;
    const received = combinedActivity(this.summaries()).filter((m) => m.direction === 'received');
    const first = this.seen === null;
    const r = findNew(this.seen ?? { addrs: [], txids: [] }, first ? [] : received, read);
    // First visit ever: everything already there counts as seen.
    this.seen = first ? markSeen(r.seen, received.map((m) => m.txid)) : r.seen;
    const fresh = r.fresh.filter((m) => !this.freshIds.has(m.txid));
    for (const m of fresh) {
      this.freshIds.add(m.txid);
      this.freshSum += m.deltaKoinu;
    }
    this.deps.store.saveSeen(this.seen);
    const ring = fresh.length > 0 && !this.firstRead;
    this.firstRead = false;
    if (!ring) return;
    const sum = fresh.reduce((a, m) => a + m.deltaKoinu, 0n);
    const who = [...new Set(fresh.map((m) => this.nameOf(m.address)))].join(', ');
    const text = `Received ${formatDoge(sum)} DOGE` + (fresh.length > 1 ? ` in ${fresh.length} payments` : '');
    this.say(`${text}, ${who}.`);
    if (document.visibilityState !== 'visible') {
      this.unseenWhileHidden += fresh.length;
      document.title = `(${this.unseenWhileHidden}) ${this.baseTitle}`;
    }
    if (this.cfg.alerts === 'sound' || this.cfg.alerts === 'notify') chime();
    if (this.cfg.alerts === 'notify' && document.visibilityState !== 'visible' && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(text, { body: who, tag: 'dogejs-watch', icon: '/images/icon-180.png' });
      } catch {
        /* some browsers only allow notifications from a service worker; the sound and the tab title still tell */
      }
    }
  }

  /** The visitor has had the page in front of them: what was new is now seen (it stays highlighted until they leave). */
  private commitSeen(): void {
    if (this.demo || !this.seen || this.freshIds.size === 0) return;
    this.seen = markSeen(this.seen, this.freshIds);
    this.deps.store.saveSeen(this.seen);
  }

  private markAllSeen(): void {
    this.commitSeen();
    this.freshIds.clear();
    this.freshSum = 0n;
    this.renderBody();
  }

  /* ---------- routing ---------- */

  private route(first = false): void {
    if (isAddLink(location.hash)) {
      this.readLink();
      void first;
      this.linkBox.querySelector<HTMLElement>('#wa-link-h')?.focus();
      return;
    }
    const m = /^#a\/([A-Za-z0-9]+)$/.exec(location.hash);
    const addr = m?.[1];
    const prev = this.view;
    if (addr && this.items().some((i) => i.address === addr)) {
      this.view = { kind: 'addr', address: addr };
      if (prev.kind !== 'addr' || prev.address !== addr) {
        this.dFilter = { dir: 'all', from: '', to: '' };
        this.dShown = 40;
      }
    } else this.view = { kind: 'dash' };
    this.renderAll();
    if (!first) {
      const h = this.body.querySelector<HTMLElement>('[data-focus]');
      h?.focus({ preventScroll: false });
    }
  }

  /* ---------- add from a link (#add=...) ---------- */

  private dropFragment(): void {
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  }

  /** Reads an add link into a confirmation card. Nothing is added here, and nothing is fetched. */
  private readLink(): void {
    const link = parseAddLink(location.hash, this.list, this.list.length ? this.network() : null);
    // A secret must not stay in the address bar even for a moment; anything else stays until the visitor decides.
    if (link.secret) this.dropFragment();
    this.pendingLink = link;
    this.view = { kind: 'dash' };
    this.renderAll();
  }

  private closeLink(message?: string): void {
    this.pendingLink = null;
    this.dropFragment();
    clear(this.linkBox);
    if (message) this.say(message);
    this.renderAll();
    this.body.querySelector<HTMLElement>('[data-focus]')?.focus({ preventScroll: true });
  }

  private renderLink(): void {
    clear(this.linkBox);
    const link = this.pendingLink;
    if (!link) return;
    const n = link.fresh.length;
    const title = n === 0 ? 'Nothing to add from this link' : n === 1 ? 'Add this address to your watch list?' : `Add these ${n} addresses to your watch list?`;
    const rows = el('ul', { class: 'wa-linkrows' });
    for (const r of link.rows) {
      const p = addressParts(r.address);
      const ok = r.status === 'ok';
      const soft = r.status === 'known' || r.status === 'duplicate';
      rows.append(
        el(
          'li',
          { class: ok ? 'is-ok' : soft ? 'is-known' : 'is-bad' },
          el('code', { class: 'wa-linkaddr' }, el('b', {}, p.head), p.middle, el('b', {}, p.tail)),
          ok && r.label ? el('span', { class: 'wa-linkname' }, 'Name: ', r.label) : null,
          r.message ? el('span', { class: soft ? 'u-help wa-linkmsg' : 'u-bad wa-linkmsg' }, r.message) : null,
        ),
      );
    }
    const card = el(
      'section',
      { class: 'wa-linkcard u-card', id: 'wa-link', 'aria-labelledby': 'wa-link-h' },
      el('h2', { class: 'wa-h', id: 'wa-link-h', tabindex: '-1' }, title),
      link.rows.length ? rows : null,
      link.capped ? el('p', { class: 'u-help', id: 'wa-link-capped' }, 'A link adds at most 10 addresses, so the rest were not read.') : null,
      link.problem && n === 0 ? el('p', { class: link.secret || !link.rows.every((r) => r.status === 'known' || r.status === 'duplicate') ? 'u-bad' : 'u-help', id: 'wa-link-problem' }, link.problem) : null,
      n > 0 ? el('p', { class: 'u-help wa-linkwhy' }, 'Nothing is added until you tap Add. Compare the first and last characters with the address you expect.') : null,
      el(
        'div',
        { class: 'u-row wa-linkbtns' },
        n > 0
          ? el('button', { type: 'button', class: 'u-btn accent', id: 'wa-link-add', onclick: () => { const items = link.fresh; this.pendingLink = null; this.dropFragment(); this.addItems(items); this.say(`Added ${items.length} ${items.length === 1 ? 'address' : 'addresses'}.`); this.body.querySelector<HTMLElement>('[data-focus]')?.focus({ preventScroll: true }); } }, n === 1 ? 'Add' : `Add ${n}`)
          : null,
        el('button', { type: 'button', class: 'u-btn alt', id: 'wa-link-no', onclick: () => this.closeLink() }, n > 0 ? 'Not now' : 'OK'),
      ),
    );
    this.linkBox.append(card);
  }

  /* ---------- scan a QR code (where the browser can) ---------- */

  private canScan(): boolean {
    const w = window as unknown as { BarcodeDetector?: unknown };
    return typeof w.BarcodeDetector === 'function' && typeof navigator.mediaDevices?.getUserMedia === 'function';
  }

  private scanButton(id: string, into: () => HTMLInputElement | HTMLTextAreaElement, after?: () => void): HTMLButtonElement | null {
    if (!this.canScan()) return null;
    return el('button', { type: 'button', class: 'u-btn alt sm wa-scanbtn', id, onclick: (e: Event) => void this.scan(e.currentTarget as Element, into, after) }, 'Scan a QR code');
  }

  /** Reads one QR code with the camera and puts the address it holds into a field (the field's own checks then run). */
  private async scan(opener: Element, into: () => HTMLInputElement | HTMLTextAreaElement, after?: () => void): Promise<void> {
    const m = this.scanModal;
    clear(m.body);
    clear(m.foot);
    const video = el('video', { class: 'wa-scanvideo', playsinline: true, muted: true, 'aria-label': 'Camera view' }) as HTMLVideoElement;
    const msg = el('p', { class: 'u-help', id: 'wa-scan-msg', role: 'status', 'aria-live': 'polite' }, 'Point the camera at the QR code of the address. Only the address is read.');
    m.body.append(video, msg);
    m.foot.append(el('button', { type: 'button', class: 'u-btn alt', id: 'wa-scan-stop', onclick: () => m.close() }, 'Cancel'));
    m.open(opener);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    } catch {
      msg.textContent = 'The camera could not be started. Type or paste the address instead.';
      return;
    }
    let live = true;
    this.stopScan = () => {
      live = false;
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      this.stopScan = null;
    };
    if (!m.dialog.open) return this.stopScan();
    video.srcObject = stream;
    await video.play().catch(() => undefined);
    const Det = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> } }).BarcodeDetector;
    const det = new Det({ formats: ['qr_code'] });
    const tick = async (): Promise<void> => {
      if (!live) return;
      try {
        const raw = (await det.detect(video))[0]?.rawValue;
        if (raw) {
          if (looksSecret(raw) || looksSecret(addressFromScan(raw))) {
            msg.className = 'u-bad';
            msg.textContent = 'That QR code holds a private key or recovery phrase, so it was not read. Scan the address instead.';
            window.setTimeout(() => void tick(), 1500);
            return;
          }
          const field = into();
          const got = addressFromScan(raw);
          field.value = field instanceof HTMLTextAreaElement && field.value.trim() ? field.value.replace(/\s*$/, '\n') + got : got;
          m.close();
          field.dispatchEvent(new Event('input', { bubbles: true }));
          after?.();
          return;
        }
      } catch {
        /* keep looking */
      }
      window.setTimeout(() => void tick(), 250);
    };
    void tick();
  }

  /* ---------- rendering ---------- */

  private renderAll(): void {
    this.app.dataset.theme = this.cfg.theme;
    this.updateBar();
    this.renderNotes();
    this.renderLink();
    this.renderBody();
  }

  private buildBar(): void {
    this.statusChip = el('span', { class: 'wa-chip', id: 'wa-status' });
    this.refreshBtn = el('button', { type: 'button', class: 'ap-textbtn', id: 'wa-refresh', onclick: () => void this.refresh(true) }, 'Refresh');
    put(
      this.bar,
      el('div', { class: 'wa-bar-l' }, this.statusChip),
      el('div', { class: 'wa-bar-r' }, this.refreshBtn, gearButton('wa-settings-btn', (e) => this.openSettings(e.currentTarget as Element))),
    );
  }

  private updateBar(): void {
    const has = this.items().length > 0;
    this.refreshBtn.disabled = this.busy || !has;
    this.refreshBtn.textContent = this.busy ? 'Refreshing…' : 'Refresh';
    this.bar.hidden = !has;
    const chip = this.statusChip;
    chip.className = 'wa-chip';
    clear(chip);
    if (this.demo) {
      chip.classList.add('has-demo');
      chip.append(el('span', { class: 'ap-demo' }, 'Demo'), 'Simulated data');
    } else if (this.offline && has) {
      chip.append('Offline · saved data');
    } else if (this.busy) {
      chip.append(this.usingPublic() ? 'Reading from the free service…' : 'Reading from your server…');
    } else if (!has) {
      chip.append('No addresses yet');
    } else if (this.handles().length === 0) {
      chip.append('No server yet');
    } else if (this.lastRefresh && this.allFailed()) {
      chip.classList.add('is-warn');
      chip.append('Could not update');
    } else if (this.lastRefresh) {
      chip.classList.add('is-ok');
      chip.append(`Updated ${ago(this.lastRefresh, this.now())}`);
    } else {
      chip.append('Not read yet');
    }
  }

  private renderNotes(): void {
    clear(this.notes);
    const add = (cls: string, ...kids: (Node | string)[]) => this.notes.append(el('div', { class: 'ap-notice ' + cls, role: 'note' }, ...kids));
    if (this.demo) {
      add('is-demo', el('span', {}, 'Demo with simulated addresses. Nothing is read from a network or saved.'), el('button', { type: 'button', class: 'u-btn alt sm', id: 'wa-leave-demo', onclick: () => this.leaveDemo() }, 'Leave the demo'));
      return;
    }
    if (!this.deps.store.ok) add('is-warn', 'This browser would not save your list, so it will be gone when you close this page. Export it from Advanced to keep a copy.');
    if (this.offline && this.list.length) add('is-warn', 'You are offline. Showing what was saved on ' + (this.newestSaved() ? this.dateText(this.newestSaved()) : 'this device') + '.');
    else if (this.list.length && this.pausedUntil > this.now()) {
      add('is-warn', el('span', {}, pausedText(this.pausedUntil, this.now()) + ' Showing the last saved data.'), el('button', { type: 'button', class: 'ap-textbtn', id: 'wa-note-settings', onclick: (e) => this.openSettings(e.currentTarget as Element) }, 'Change'));
    } else if (this.list.length && this.handles().length === 0) {
      add('', el('span', {}, this.network() === 'testnet' ? 'Live checking needs your own server. Showing what is saved.' : 'No server is set up, so balances cannot be read yet.'), el('button', { type: 'button', class: 'ap-textbtn', id: 'wa-note-settings', onclick: (e) => this.openSettings(e.currentTarget as Element) }, 'Change'));
    } else if (this.list.length && !this.busy) {
      if (this.usingPublic()) {
        this.notes.append(publicServiceNotice('wa-free-note', 'Turn off', () => {
          this.cfg = { ...this.cfg, freeService: false };
          this.persist();
          this.renderAll();
        }));
      }
      const errs = [...this.results.values()].filter((v) => v.state === 'error' && v.error);
      if (errs.length && errs.length === this.list.length) {
        const k = (errs[0] as AddrView).error as ReadError;
        add('is-warn', el('span', {}, k.kind === 'timeout' ? 'The server did not answer. ' : k.message + ' '), el('span', {}, 'Showing the last saved data where there is any.'), el('button', { type: 'button', class: 'ap-textbtn', id: 'wa-retry', onclick: () => void this.refresh(true) }, 'Try again'));
      }
    }
  }

  /** True when the last read failed for every address in the list (then the bar says so instead of "Updated"). */
  private allFailed(): boolean {
    const items = this.items();
    if (!items.length) return false;
    return items.every((i) => this.results.get(i.address)?.state === 'error');
  }

  private newestSaved(): number {
    let n = 0;
    for (const v of this.results.values()) if (v.savedAt && v.savedAt > n) n = v.savedAt;
    return n;
  }

  private renderBody(): void {
    const active = document.activeElement as HTMLElement | null;
    const fk = active && this.body.contains(active) ? active.dataset.fk : undefined;
    clear(this.body);
    this.app.classList.toggle('is-empty', this.items().length === 0);
    // While an add link waits for a decision, its card is the one thing on an empty screen (one main action).
    if (this.items().length === 0) {
      if (!this.pendingLink) this.body.append(this.emptyState());
    }
    else if (this.view.kind === 'addr') this.body.append(this.detailView(this.view.address));
    else this.body.append(this.dashboard());
    if (fk) this.body.querySelector<HTMLElement>(`[data-fk="${fk}"]`)?.focus({ preventScroll: true });
  }

  private emptyState(): HTMLElement {
    const input = el('input', { type: 'text', id: 'wa-first', class: 'ap-big', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'D...', 'aria-describedby': 'wa-first-state' });
    const state = el('p', { class: 'u-help ap-state', id: 'wa-first-state', role: 'status', 'aria-live': 'polite' }, 'Balances and recent activity appear right away.');
    const check = () => {
      const r = firstAddressStep(input.value, this.list, this.network());
      if (r.kind === 'empty') {
        state.className = 'u-help ap-state';
        state.textContent = 'Balances and recent activity appear right away.';
      } else if (r.kind === 'secret') {
        input.value = '';
        state.className = 'u-help ap-state u-bad';
        state.textContent = r.message;
      } else if (r.kind === 'add') {
        state.className = 'u-help ap-state u-ok';
        state.textContent = 'Looks good.';
        this.addItems(r.items);
      } else {
        state.className = 'u-help ap-state' + (r.bad ? ' u-bad' : '');
        state.textContent = r.message;
      }
    };
    input.addEventListener('input', check);
    input.addEventListener('paste', () => window.setTimeout(check, 0));
    return el(
      'div',
      { class: 'ap-one u-card' },
      el('h2', { class: 'wa-h', tabindex: '-1', 'data-focus': '' }, 'Paste a Dogecoin address'),
      el('label', { class: 'ap-sr', for: 'wa-first' }, 'Dogecoin address'),
      input,
      state,
      el('div', { class: 'wa-first-bar' }, this.scanButton('wa-first-scan', () => input), gearButton('wa-empty-more', (e) => this.openSettings(e.currentTarget as Element))),
    );
  }

  /* ---------- dashboard ---------- */

  private summaries(): (AddressSummary | undefined)[] {
    return this.items().map((i) => this.results.get(i.address)?.summary);
  }

  private spark(values: readonly bigint[], label: string): HTMLElement {
    const p = sparkPaths(values, 160, 40, 3);
    const box = el('span', { class: 'wa-spark', role: 'img', 'aria-label': label });
    if (p.line) box.innerHTML = `<svg viewBox="0 0 160 40" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path class="a" d="${p.area}"/><path class="l" d="${p.line}"/></svg>`;
    return box;
  }

  private series(s: AddressSummary): bigint[] {
    const end = this.now();
    return bucketSeries(pointsOf(s), end - SPARK_DAYS * DAY, end, SPARK_BUCKETS);
  }

  private dashboard(): HTMLElement {
    const sums = this.summaries();
    const loaded = sums.filter((s): s is AddressSummary => !!s);
    const t = totalOf(sums);
    const rate = this.rateInfo();
    const anyLoading = [...this.results.values()].some((v) => v.state === 'loading');

    const totalVals = sumSeries(loaded.map((s) => this.series(s)));
    const total = el(
      'section',
      { class: 'wa-total u-card flat', 'aria-labelledby': 'wa-total-h' },
      el('p', { class: 'wa-eyebrow', id: 'wa-total-h' }, 'Total balance'),
      loaded.length === 0 && anyLoading
        ? el('p', { class: 'wa-big is-wait' }, 'Reading…')
        : loaded.length === 0
          ? el('p', { class: 'wa-big is-wait' }, '—')
          : el('p', { class: 'wa-big', id: 'wa-total' }, formatDoge(t.confirmedKoinu), el('span', { class: 'wa-unit' }, 'DOGE')),
      loaded.length && rate ? el('p', { class: 'wa-fiat', id: 'wa-total-fiat' }, '≈ ' + this.fiat(t.confirmedKoinu), el('small', {}, ` ${this.rateLabel()}`)) : null,
      this.freshIds.size > 0 ? el('p', { class: 'wa-newline', id: 'wa-new' }, el('span', { class: 'wa-tag wa-new' }, 'New'), `+${formatDoge(this.freshSum)} DOGE in ${this.freshIds.size} payment${this.freshIds.size === 1 ? '' : 's'} since you last looked`, el('button', { type: 'button', class: 'ap-textbtn', id: 'wa-new-seen', onclick: () => this.markAllSeen() }, 'Mark as seen')) : null,
      t.pendingKoinu !== 0n && loaded.length ? el('p', { class: 'wa-pending', id: 'wa-total-pending' }, el('span', { class: 'wa-tag' }, 'Pending'), `${t.pendingKoinu > 0n ? '+' : '−'}${formatDoge(t.pendingKoinu < 0n ? -t.pendingKoinu : t.pendingKoinu)} DOGE`, rate ? el('small', {}, ' ' + this.fiat(t.pendingKoinu)) : null) : null,
      loaded.length ? this.spark(totalVals, `Combined balance over the last ${SPARK_DAYS} days`) : null,
      el('p', { class: 'wa-cap' }, `${this.items().length} ${this.items().length === 1 ? 'address' : 'addresses'}${loaded.length ? ` · last ${SPARK_DAYS} days` : ''}`),
    );

    const cards = el('ul', { class: 'wa-cards', 'aria-label': 'Addresses' });
    for (const it of this.items()) cards.append(el('li', {}, this.addressCard(it.address)));

    const addMore = this.demo ? null : el('p', { class: 'ap-quiet' }, el('button', { type: 'button', class: 'ap-textbtn', id: 'wa-add-btn', onclick: (e) => this.openAdd(e.currentTarget as Element) }, 'Add another address'));
    const left = el('div', { class: 'wa-col' }, total, el('h2', { class: 'wa-h2', tabindex: '-1', 'data-focus': '' }, 'Addresses'), cards, addMore);
    const right = el('div', { class: 'wa-col' }, this.activityCard());
    return el('div', { class: 'wa-grid' }, left, right);
  }

  private flag(v: AddrView | undefined): HTMLElement | null {
    if (!v) return null;
    if (v.result?.disagreement) {
      const d = v.result.disagreement;
      return el(
        'div',
        { class: 'wa-flag', role: 'group', 'aria-label': 'Servers report different balances' },
        el('b', {}, 'Servers report different balances'),
        el('ul', {}, ...d.readings.map((r) => el('li', {}, el('span', { class: 'wa-mono' }, hostOf(r.server)), ': ', formatDoge(r.confirmedKoinu ?? 0n), ' DOGE'))),
        el('small', {}, d.maybeBehind ? 'The servers are on different block heights, so one may simply be a block behind. Refresh in a minute.' : 'Showing the first server. Refresh, or check each server in Advanced.'),
      );
    }
    if (v.state === 'error' && v.error) {
      if (this.allFailed() && !this.offline) return v.summary && v.savedAt ? el('div', { class: 'wa-flag is-err' }, el('small', {}, `Showing the copy saved ${ago(v.savedAt, this.now())}.`)) : null;
      return el('div', { class: 'wa-flag is-err' }, el('span', {}, v.error.kind === 'no-server' ? 'No server is set up.' : v.error.kind === 'timeout' ? 'The server did not answer.' : v.error.message), v.summary && v.savedAt ? el('small', {}, ` Showing the copy saved ${ago(v.savedAt, this.now())}.`) : null);
    }
    return null;
  }

  private addressCard(address: string): HTMLElement {
    const v = this.results.get(address);
    const s = v?.summary;
    const rate = this.rateInfo();
    const body: (Node | string | null)[] = [];
    body.push(
      el('span', { class: 'wa-ac-top' }, el('b', { class: 'wa-ac-name' }, this.nameOf(address)), this.labelOf(address) ? el('span', { class: 'wa-mono wa-ac-addr' }, shorten(address, 8, 6)) : null),
    );
    if (s) {
      body.push(
        el('span', { class: 'wa-ac-bal' }, formatDoge(s.confirmedKoinu), el('span', { class: 'wa-unit' }, 'DOGE')),
        rate ? el('span', { class: 'wa-ac-fiat' }, '≈ ' + this.fiat(s.confirmedKoinu)) : null,
        s.pendingKoinu !== 0n ? el('span', { class: 'wa-pending' }, el('span', { class: 'wa-tag' }, 'Pending'), `${s.pendingKoinu > 0n ? '+' : '−'}${formatDoge(s.pendingKoinu < 0n ? -s.pendingKoinu : s.pendingKoinu)}`) : null,
        this.spark(this.series(s), `Balance of ${this.nameOf(address)} over the last ${SPARK_DAYS} days`),
        el('span', { class: 'wa-ac-last' }, s.lastActivity ? `Last activity ${ago(s.lastActivity, this.now())}` : s.txCount ? 'No confirmed activity yet' : 'No activity yet'),
      );
    } else if (v?.state === 'loading') {
      body.push(el('span', { class: 'wa-skel' }), el('span', { class: 'wa-skel short' }));
    } else if (v?.state === 'error') {
      body.push(el('span', { class: 'wa-ac-bal is-wait' }, '—'), el('span', { class: 'wa-ac-last' }, 'No data yet'));
    } else if (this.handles().length === 0) {
      body.push(el('span', { class: 'wa-ac-bal is-wait' }, '—'), el('span', { class: 'wa-ac-last' }, 'Needs a server'));
    } else {
      body.push(el('span', { class: 'wa-ac-bal is-wait' }, '—'), el('span', { class: 'wa-ac-last' }, 'Not read yet'));
    }
    const link = el('a', { class: 'wa-ac-link', href: '#a/' + address, 'data-fk': 'c-' + address, 'aria-label': `${this.nameOf(address)}, open details` }, ...body);
    const wrap = el('div', { class: 'wa-ac u-card flat' + (v?.state === 'loading' ? ' is-loading' : ''), 'aria-busy': v?.state === 'loading' ? 'true' : 'false' }, link);
    const flag = this.flag(v);
    if (flag) wrap.append(flag);
    return wrap;
  }

  /* activity */

  private activityCard(): HTMLElement {
    const all = combinedActivity(this.summaries());
    const items = all.filter((m) => this.actFilter === 'all' || (this.actFilter === 'received' ? m.direction === 'received' : m.direction !== 'received'));
    const head = el('div', { class: 'wa-act-head' }, el('h2', { class: 'wa-h2' }, 'Recent activity'),
      all.length > 0 ? el('button', { type: 'button', class: 'ap-textbtn', id: 'wa-act-filter', 'aria-expanded': String(this.actFilterOpen), onclick: () => { this.actFilterOpen = !this.actFilterOpen; this.renderBody(); } }, this.actFilterOpen ? 'Hide filter' : 'Filter') : null,
      this.actFilterOpen ? this.dirFilter(this.actFilter, (d) => { this.actFilter = d; this.actShown = 12; this.renderBody(); }, 'act') : null);
    const list = el('ul', { class: 'wa-actlist', 'aria-label': 'Transactions, newest first' });
    if (items.length === 0) {
      const anyLoading = [...this.results.values()].some((v) => v.state === 'loading' || v.state === 'idle');
      list.append(el('li', { class: 'wa-act-empty' }, all.length === 0 ? (anyLoading ? 'Reading transactions…' : this.handles().length === 0 && !this.demo ? 'Transactions appear here once a server is set up.' : 'No transactions yet.') : 'No transactions match this filter.'));
    }
    let lastDay = '';
    for (const m of items.slice(0, this.actShown)) {
      const key = m.time === undefined ? 'pending' : dayKey(m.time);
      if (key !== lastDay) {
        lastDay = key;
        list.append(el('li', { class: 'wa-dayhead' }, m.time === undefined ? 'Waiting for a block' : dayLabel(m.time, this.now())));
      }
      list.append(this.actRow(m, true, m.time !== undefined));
    }
    const more = items.length > this.actShown ? el('button', { type: 'button', class: 'u-btn alt sm wa-more', id: 'wa-act-more', onclick: () => { this.actShown += 30; this.renderBody(); } }, `Show more (${items.length - this.actShown} left)`) : null;
    return el('section', { class: 'wa-actcard u-card flat', 'aria-label': 'Combined activity' }, head, list, more);
  }

  private dirFilter(cur: Dir, set: (d: Dir) => void, id: string): HTMLElement {
    const g = el('div', { class: 'wa-seg', role: 'group', 'aria-label': 'Filter by direction' });
    for (const [v, t] of [['all', 'All'], ['received', 'Received'], ['sent', 'Sent']] as const) {
      g.append(el('button', { type: 'button', class: 'wa-segbtn', 'aria-pressed': String(cur === v), id: `wa-${id}-${v}`, onclick: () => set(v) }, t));
    }
    return g;
  }

  private explorer(kind: 'tx' | 'address', value: string): string | null {
    const net = this.network();
    const tpl = net === 'testnet' ? this.cfg.explorerTestnet : this.cfg.explorer;
    return tpl ? explorerLink(tpl, kind, value) : null;
  }

  private copyBtn(text: string, label: string, cls = 'ap-textbtn'): HTMLButtonElement {
    const b = el('button', { type: 'button', class: cls, 'aria-label': label }, 'Copy');
    b.addEventListener('click', async () => {
      const ok = await copyWithFlash(b, text);
      this.say(ok ? 'Copied to the clipboard.' : 'Could not copy.');
    });
    return b;
  }

  private txCell(m: Movement): HTMLElement {
    const link = this.explorer('tx', m.txid);
    return el('span', { class: 'wa-txid' }, el('span', { class: 'wa-mono', title: m.txid }, shorten(m.txid, 8, 6)), this.copyBtn(m.txid, 'Copy transaction id ' + shorten(m.txid, 8, 6)), link ? el('a', { class: 'ap-textbtn', href: link, target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'View transaction ' + shorten(m.txid, 8, 6) + ' in the block explorer' }, 'Explorer ↗') : null);
  }

  private amountText(m: Movement): { sign: string; text: string } {
    const abs = m.deltaKoinu < 0n ? -m.deltaKoinu : m.deltaKoinu;
    return { sign: m.deltaKoinu > 0n ? '+' : m.deltaKoinu < 0n ? '−' : '', text: formatDoge(abs) };
  }

  private actRow(m: Movement, showAddr: boolean, timeOnly = false): HTMLElement {
    const a = this.amountText(m);
    const cls = m.direction === 'received' ? 'is-in' : m.direction === 'sent' ? 'is-out' : 'is-self';
    const when = m.time !== undefined ? el('time', { datetime: new Date(m.time).toISOString(), title: this.dateText(m.time) }, timeOnly ? new Date(m.time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : this.dateText(m.time)) : el('span', {}, 'Waiting for a block');
    const isNew = this.freshIds.has(m.txid) && m.direction === 'received';
    return el(
      'li',
      { class: 'wa-act ' + cls + (isNew ? ' is-new' : '') },
      el('span', { class: 'wa-dir', 'aria-hidden': 'true' }, m.direction === 'received' ? '↓' : m.direction === 'sent' ? '↑' : '⇄'),
      el('div', { class: 'wa-act-main' },
        el('div', { class: 'wa-act-top' },
          el('span', { class: 'wa-act-title' }, el('b', {}, DIRECTION_LABEL[m.direction]), showAddr ? el('a', { class: 'wa-act-who', href: '#a/' + m.address }, this.nameOf(m.address)) : null, m.confirmed ? null : el('span', { class: 'wa-tag' }, 'Pending'), isNew ? el('span', { class: 'wa-tag wa-new' }, 'New') : null),
          el('span', { class: 'wa-act-amt' }, el('span', { class: 'wa-amt' }, el('span', { class: 'wa-sign' }, a.sign), a.text, el('span', { class: 'wa-unit' }, 'DOGE')), this.rateInfo() ? el('small', {}, this.fiat(m.deltaKoinu < 0n ? -m.deltaKoinu : m.deltaKoinu)) : null),
        ),
        showAddr
          ? this.compactRest(m, when)
          : el('div', { class: 'wa-act-sub' }, when, el('span', { class: 'wa-dot', 'aria-hidden': 'true' }, '·'), el('span', {}, confirmationsText(m.confirmations)), m.feeKoinu !== undefined && m.direction !== 'received' ? el('span', { class: 'wa-fee' }, `fee ${formatDoge(m.feeKoinu)}`) : null),
        showAddr ? null : el('div', { class: 'wa-act-tx' }, this.txCell(m)),
      ),
    );
  }

  /** Dashboard row: just the time; the transaction details open on demand. */
  private compactRest(m: Movement, when: HTMLElement): HTMLElement {
    const more = el('div', { class: 'wa-act-more', hidden: true },
      el('div', { class: 'wa-act-sub' }, el('span', {}, confirmationsText(m.confirmations)), m.feeKoinu !== undefined && m.direction !== 'received' ? el('span', { class: 'wa-fee' }, `fee ${formatDoge(m.feeKoinu)}`) : null),
      el('div', { class: 'wa-act-tx' }, this.txCell(m)));
    const btn = el('button', { type: 'button', class: 'ap-textbtn wa-act-det', 'aria-expanded': 'false' }, 'Details');
    btn.addEventListener('click', () => {
      more.hidden = !more.hidden;
      btn.setAttribute('aria-expanded', String(!more.hidden));
      btn.textContent = more.hidden ? 'Details' : 'Hide details';
    });
    return el('div', {}, el('div', { class: 'wa-act-sub' }, when, btn), more);
  }

  /* ---------- address detail ---------- */

  private detailView(address: string): HTMLElement {
    const v = this.results.get(address);
    const s = v?.summary;
    const name = this.nameOf(address);
    const rate = this.rateInfo();
    const link = this.explorer('address', address);

    const head = el(
      'section',
      { class: 'wa-dhead u-card flat' },
      el('a', { class: 'wa-back', href: '#', id: 'wa-back', onclick: (e: Event) => { e.preventDefault(); location.hash = ''; if (!location.hash) history.replaceState(null, '', location.pathname + location.search); this.route(); } }, '← All addresses'),
      el('h2', { class: 'wa-dname', tabindex: '-1', 'data-focus': '' }, this.labelOf(address) || 'Address'),
      el('p', { class: 'wa-mono wa-daddr', id: 'wa-daddr' }, address),
      el('div', { class: 'u-row wa-dbtns' },
        this.copyBtn(address, 'Copy address ' + shorten(address), 'u-btn alt sm'),
        link ? el('a', { class: 'u-btn alt sm', href: link, target: '_blank', rel: 'noopener noreferrer' }, 'Open in explorer ↗') : null,
        this.demo ? null : el('button', { type: 'button', class: 'u-btn alt sm', id: 'wa-rename', onclick: (e) => this.openRename(address, e.currentTarget as Element) }, 'Rename'),
        this.demo ? null : el('button', { type: 'button', class: 'u-btn alt sm', id: 'wa-remove', onclick: (e) => this.openRemove(address, e.currentTarget as Element) }, 'Remove'),
      ),
      s
        ? el('div', { class: 'wa-dbal' },
            el('p', { class: 'wa-eyebrow' }, 'Balance'),
            el('p', { class: 'wa-big', id: 'wa-dbal' }, formatDoge(s.confirmedKoinu), el('span', { class: 'wa-unit' }, 'DOGE')),
            rate ? el('p', { class: 'wa-fiat' }, '≈ ' + this.fiat(s.confirmedKoinu)) : null,
            s.pendingKoinu !== 0n ? el('p', { class: 'wa-pending' }, el('span', { class: 'wa-tag' }, 'Pending'), `${s.pendingKoinu > 0n ? '+' : '−'}${formatDoge(s.pendingKoinu < 0n ? -s.pendingKoinu : s.pendingKoinu)} DOGE`) : null,
            this.spark(this.series(s), `Balance of ${name} over the last ${SPARK_DAYS} days`),
            el('p', { class: 'wa-cap' }, `${s.txCount} transactions${s.lastActivity ? ' · last activity ' + ago(s.lastActivity, this.now()) : ''}`),
          )
        : el('p', { class: 'wa-ac-last' }, v?.state === 'loading' ? 'Reading…' : 'No data yet. Refresh to read this address.'),
      this.flag(v),
      s && !s.complete ? el('p', { class: 'u-help' }, s.anchored ? `Only the latest ${s.txCount} transactions were read. The balance comes from the server's unspent outputs.` : `Only the latest ${s.txCount} transactions were read, so this balance may be incomplete.`) : null,
      s && s.movements.some((m) => !m.exact) ? el('p', { class: 'u-help' }, 'Some transactions did not say where their inputs came from, so a spend from this address may be missing.') : null,
    );

    const qr = el('div', { class: 'wa-qr ap-qr' });
    qr.innerHTML = qrSvg(address, 'QR code of the address ' + address);
    const left = el('div', { class: 'wa-col' }, head, el('section', { class: 'wa-qrcard u-card flat' }, el('p', { class: 'wa-eyebrow' }, 'Address QR code'), qr, el('p', { class: 'u-help' }, 'Scan to copy the address into a wallet. This only encodes the address.')));
    const right = el('div', { class: 'wa-col' }, this.historyCard(address, s));
    return el('div', { class: 'wa-grid wa-detail' }, left, right);
  }

  private historyCard(address: string, s: AddressSummary | undefined): HTMLElement {
    const f = this.dFilter;
    const all = s?.movements ?? [];
    const from = f.from ? this.localDayStart(f.from) : undefined;
    const to = f.to ? this.localDayStart(f.to) + DAY - 1 : undefined;
    const rows = all.filter((m) => {
      if (f.dir === 'received' && m.direction !== 'received') return false;
      if (f.dir === 'sent' && m.direction === 'received') return false;
      if (m.time === undefined) return to === undefined || to >= this.now();
      if (from !== undefined && m.time < from) return false;
      if (to !== undefined && m.time > to) return false;
      return true;
    });
    const fromIn = el('input', { type: 'date', id: 'wa-f-from', class: 'wa-date', 'aria-label': 'From date', value: f.from });
    const toIn = el('input', { type: 'date', id: 'wa-f-to', class: 'wa-date', 'aria-label': 'To date', value: f.to });
    fromIn.addEventListener('change', () => { this.dFilter.from = fromIn.value; this.dShown = 40; this.renderBody(); });
    toIn.addEventListener('change', () => { this.dFilter.to = toIn.value; this.dShown = 40; this.renderBody(); });
    const filters = el('div', { class: 'wa-filters' },
      this.dirFilter(f.dir, (d) => { this.dFilter.dir = d; this.dShown = 40; this.renderBody(); }, 'd'),
      el('label', { class: 'wa-flab', for: 'wa-f-from' }, 'From', fromIn),
      el('label', { class: 'wa-flab', for: 'wa-f-to' }, 'To', toIn),
      f.from || f.to || f.dir !== 'all' ? el('button', { type: 'button', class: 'ap-textbtn', id: 'wa-f-clear', onclick: () => { this.dFilter = { dir: 'all', from: '', to: '' }; this.renderBody(); } }, 'Clear filters') : null,
    );
    const table = el('table', { class: 'wa-table', id: 'wa-history' },
      el('caption', { class: 'ap-offscreen' }, 'Transactions of this address with the balance after each one'),
      el('thead', {}, el('tr', {}, ...['Date', 'Direction', 'Amount', 'Balance after', 'Confirmations', 'Transaction'].map((h, i) => el('th', { scope: 'col', class: i === 2 || i === 3 ? 'num' : '' }, h)))),
    );
    const tb = el('tbody');
    for (const m of rows.slice(0, this.dShown)) {
      const a = this.amountText(m);
      const cls = m.direction === 'received' ? 'is-in' : m.direction === 'sent' ? 'is-out' : 'is-self';
      tb.append(el('tr', { class: cls },
        el('td', { 'data-label': 'Date' }, m.time !== undefined ? el('time', { datetime: new Date(m.time).toISOString(), title: this.dateText(m.time) }, this.dateText(m.time)) : 'Waiting for a block'),
        el('td', { 'data-label': 'Direction' }, el('span', { class: 'wa-dirtxt' }, DIRECTION_LABEL[m.direction]), m.feeKoinu !== undefined && m.direction !== 'received' ? el('small', { class: 'wa-fee' }, ` fee ${formatDoge(m.feeKoinu)}`) : null),
        el('td', { class: 'num wa-amt', 'data-label': 'Amount' }, el('span', { class: 'wa-amtv' }, a.sign + a.text), this.rateInfo() ? el('small', { class: 'wa-sub' }, this.fiat(m.deltaKoinu < 0n ? -m.deltaKoinu : m.deltaKoinu)) : null),
        el('td', { class: 'num', 'data-label': 'Balance after' }, formatDoge(m.runningKoinu)),
        el('td', { 'data-label': 'Confirmations' }, m.confirmations <= 0 ? 'Pending' : m.confirmations >= 100 ? '100+' : String(m.confirmations)),
        el('td', { 'data-label': 'Transaction' }, this.txCell(m)),
      ));
    }
    table.append(tb);
    const empty = rows.length === 0 ? el('p', { class: 'wa-act-empty' }, !s ? 'No history loaded yet.' : all.length === 0 ? 'No transactions yet.' : 'No transactions match these filters.') : null;
    const more = rows.length > this.dShown ? el('button', { type: 'button', class: 'u-btn alt sm wa-more', id: 'wa-d-more', onclick: () => { this.dShown += 60; this.renderBody(); } }, `Show more (${rows.length - this.dShown} left)`) : null;
    return el('section', { class: 'wa-hist u-card flat', 'aria-label': 'History' },
      el('div', { class: 'wa-act-head' }, el('h2', { class: 'wa-h2' }, 'History'), el('span', { class: 'wa-count', 'aria-live': 'polite' }, s ? `${rows.length} of ${all.length}` : '')),
      filters,
      rows.length ? el('div', { class: 'wa-tablewrap' }, table) : empty,
      more,
      address && s && all.length ? el('p', { class: 'u-help' }, 'Balance after is the confirmed running balance; pending transactions are added on top.') : null,
    );
  }

  private localDayStart(ymd: string): number {
    const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
    return this.deps.tzOffsetMin ? Date.UTC(y, m - 1, d) - this.tz() * 60_000 : new Date(y, m - 1, d).getTime();
  }

  /* ---------- demo ---------- */

  startDemo(): void {
    if (this.demo) return;
    this.demo = true;
    this.demoNow = this.now();
    const a = new DemoSource(this.demoNow, 'Simulated server A');
    const b = new DemoSource(this.demoNow, 'Simulated server B', DEMO_ITEMS[2].address);
    this.demoHandles = [
      { url: 'https://simulated-a.example', network: 'testnet', source: a },
      { url: 'https://simulated-b.example', network: 'testnet', source: b },
    ];
    this.results = new Map();
    this.view = { kind: 'dash' };
    this.actFilter = 'all';
    this.actShown = 12;
    this.lastRefresh = 0;
    if (location.hash.startsWith('#a/')) history.replaceState(null, '', location.pathname + location.search);
    this.renderAll();
    void this.refresh(false);
  }

  leaveDemo(): void {
    if (!this.demo) return;
    this.demo = false;
    this.demoHandles = [];
    this.cfg = this.deps.store.loadConfig();
    this.app.dataset.theme = this.cfg.theme;
    this.deps.onTheme?.(this.cfg.theme);
    this.results = new Map();
    for (const [a, c] of this.cache) this.results.set(a, { state: 'idle', summary: c.summary, savedAt: c.savedAt, fromCache: true });
    this.view = { kind: 'dash' };
    this.lastRefresh = 0;
    if (location.hash.startsWith('#a/')) history.replaceState(null, '', location.pathname + location.search);
    this.renderAll();
    if (this.list.length) void this.refresh(false);
  }

  /* ---------- add addresses ---------- */

  private pickImportFile(): void {
    const input = el('input', { type: 'file', accept: 'application/json,.json', class: 'ap-offscreen', tabindex: '-1', 'aria-hidden': 'true' });
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      input.remove();
      if (!f) return;
      if (f.size > 1_000_000) return this.showNotice('That file is too large to be a list.', true);
      const r = parseListJson(await f.text(), this.list, this.network());
      if (!r.ok) return this.showNotice(r.reason, true);
      this.addItems(r.items);
      this.showNotice(`Added ${r.items.length} ${r.items.length === 1 ? 'address' : 'addresses'} from the file.`, false);
    });
    document.body.append(input);
    input.click();
  }

  private showNotice(text: string, bad: boolean): void {
    this.notice = text;
    this.say(text);
    const n = el('div', { class: 'ap-notice ' + (bad ? 'is-warn' : 'is-ok'), role: 'status' }, text);
    this.notes.prepend(n);
    window.setTimeout(() => n.remove(), 6000);
  }

  private addItems(items: readonly { address: string; label: string }[]): void {
    if (this.demo) this.leaveDemo();
    const now = this.now();
    for (const i of items) if (!this.list.some((x) => x.address === i.address)) this.list.push({ address: i.address, label: i.label, addedAt: now });
    this.deps.store.saveList(this.list);
    this.view = { kind: 'dash' };
    this.renderAll();
    void this.refresh(false);
  }

  openAdd(opener: Element): void {
    if (this.demo) this.leaveDemo();
    const m = this.addModal;
    clear(m.body);
    clear(m.foot);
    const labels = new Map<string, string>();
    const ta = el('textarea', { id: 'wa-add-text', rows: '5', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'aria-describedby': 'wa-add-help wa-add-preview' });
    ta.setAttribute('placeholder', 'One address per line. Add a name after it if you like:\nD5bdvz9Ma1E1UPHSjccCJXfLraKiFUwHbT Savings');
    const preview = el('div', { id: 'wa-add-preview', class: 'wa-preview', role: 'status', 'aria-live': 'polite' });
    const addBtn = el('button', { type: 'button', class: 'u-btn accent', id: 'wa-add-go', disabled: true }, 'Add addresses');
    const render = () => {
      const r = parseAddressList(ta.value, this.list, this.network());
      clear(preview);
      if (r.hasSecret) {
        ta.value = '';
        preview.append(el('p', { class: 'u-bad' }, 'That looks like a private key or recovery phrase, so it was cleared. Only paste addresses here.'));
        addBtn.disabled = true;
        addBtn.textContent = 'Add addresses';
        return;
      }
      if (r.lines.length === 0) {
        addBtn.disabled = true;
        addBtn.textContent = 'Add addresses';
        return;
      }
      const ul = el('ul', { class: 'wa-plist' });
      for (const l of r.lines) {
        const good = l.status === 'ok';
        const li = el('li', { class: good ? 'is-ok' : 'is-bad' });
        if (good) {
          const inp = el('input', { type: 'text', class: 'wa-plabel', maxlength: '60', placeholder: 'Name (optional)', 'aria-label': 'Name for ' + shorten(l.address), value: labels.get(l.address) ?? l.label });
          if (!labels.has(l.address)) labels.set(l.address, l.label);
          inp.addEventListener('input', () => labels.set(l.address, inp.value));
          li.append(el('span', { class: 'u-ok wa-paddr' }, el('span', { class: 'wa-mono' }, shorten(l.address, 10, 8)), el('small', {}, ' ' + netLabel(l.network ?? ''))), inp);
        } else if (l.status === 'known' || l.status === 'duplicate') {
          // Harmless: already watched (or given twice). Said calmly, not as an error, and it does not block adding the rest.
          li.className = 'is-known';
          li.append(el('span', { class: 'wa-paddr' }, el('span', { class: 'wa-mono' }, shorten(l.address, 10, 8))), el('small', { class: 'wa-pmsg u-help' }, l.message));
        } else {
          li.append(el('span', { class: 'u-bad wa-paddr' }, el('span', { class: 'wa-mono' }, l.address ? shorten(l.address, 10, 8) : `Line ${l.line}`)), el('small', { class: 'wa-pmsg' }, l.message));
        }
        ul.append(li);
      }
      preview.append(ul);
      if (r.mixed) preview.append(el('p', { class: 'u-bad' }, 'Main network and test network addresses cannot be mixed in one list.'));
      if (r.tooMany) preview.append(el('p', { class: 'u-bad' }, 'A list holds up to 50 addresses.'));
      const n = r.fresh.length;
      addBtn.disabled = !r.canAdd;
      addBtn.textContent = n > 1 ? `Add ${n} addresses` : 'Add address';
      if (r.canAdd && r.network) preview.append(el('p', { class: 'u-help' }, `${n} valid ${n === 1 ? 'address' : 'addresses'} on the ${netLabel(r.network)}.`));
    };
    ta.addEventListener('input', render);
    addBtn.addEventListener('click', () => {
      const r = parseAddressList(ta.value, this.list, this.network());
      if (!r.canAdd) return;
      const items = r.fresh.map((l) => ({ address: l.address, label: (labels.get(l.address) ?? l.label).trim().slice(0, 60) }));
      m.close();
      this.addItems(items);
      this.say(`Added ${items.length} ${items.length === 1 ? 'address' : 'addresses'}.`);
    });
    m.body.append(
      el('label', { for: 'wa-add-text' }, 'Dogecoin addresses'),
      ta,
      el('p', { class: 'u-help', id: 'wa-add-help' }, 'Paste one or many. Watch-only: no private keys or recovery phrases are needed or accepted.'),
      preview,
      el('div', { class: 'u-row wa-import-row' }, this.scanButton('wa-add-scan', () => ta, () => ta.focus()), el('button', { type: 'button', class: 'u-btn alt sm', id: 'wa-import', onclick: () => { m.close(); this.pickImportFile(); } }, 'Import a list file')),
    );
    m.foot.append(el('button', { type: 'button', class: 'u-btn alt', onclick: () => m.close() }, 'Cancel'), addBtn);
    m.open(opener);
    ta.focus();
  }

  private openRename(address: string, opener: Element): void {
    const m = this.confirmModal;
    clear(m.body);
    clear(m.foot);
    m.head.querySelector('h3')!.textContent = 'Rename address';
    const inp = el('input', { type: 'text', id: 'wa-rename-in', maxlength: '60', autocomplete: 'off', value: this.labelOf(address) });
    const save = () => {
      const item = this.list.find((i) => i.address === address);
      if (item) item.label = inp.value.replace(/\s+/g, ' ').trim().slice(0, 60);
      this.deps.store.saveList(this.list);
      m.close();
      this.renderAll();
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    m.body.append(el('label', { for: 'wa-rename-in' }, 'Name'), inp);
    m.foot.append(el('button', { type: 'button', class: 'u-btn alt', onclick: () => m.close() }, 'Cancel'), el('button', { type: 'button', class: 'u-btn', id: 'wa-rename-go', onclick: save }, 'Save'));
    m.open(opener);
    inp.select();
  }

  private openRemove(address: string, opener: Element): void {
    this.ask('Remove this address?', `${this.nameOf(address)} stops being watched and its saved history is deleted from this browser. The address itself is not affected.`, 'Remove', opener, () => {
      this.list = this.list.filter((i) => i.address !== address);
      this.cache.delete(address);
      this.results.delete(address);
      this.deps.store.saveList(this.list);
      this.deps.store.saveCache(this.cache);
      location.hash = '';
      history.replaceState(null, '', location.pathname + location.search);
      this.view = { kind: 'dash' };
      this.renderAll();
      this.say('Address removed.');
    });
  }

  private ask(title: string, text: string, yes: string, opener: Element, go: () => void): void {
    const m = this.confirmModal;
    clear(m.body);
    clear(m.foot);
    m.head.querySelector('h3')!.textContent = title;
    m.body.append(el('p', {}, text));
    m.foot.append(
      el('button', { type: 'button', class: 'u-btn alt', onclick: () => m.close() }, 'Cancel'),
      el('button', { type: 'button', class: 'u-btn', id: 'wa-confirm-yes', onclick: () => { m.close(); go(); } }, yes),
    );
    m.open(opener);
  }

  /* ---------- export ---------- */

  private exportSources(scope: string): ExportSource[] {
    const net = this.network() ?? 'mainnet';
    return this.items()
      .filter((i) => scope === 'all' || i.address === scope)
      .map((i) => ({ address: i.address, label: i.label, network: net + (this.demo ? ' (simulated demo)' : ''), movements: this.results.get(i.address)?.summary?.movements ?? [] }));
  }

  openExport(opener: Element): void {
    const m = this.exportModal;
    clear(m.body);
    clear(m.foot);
    const now = this.now();
    const scope = el('select', { id: 'wa-x-scope', 'aria-label': 'Addresses to include' }, el('option', { value: 'all' }, 'All addresses'), ...this.items().map((i) => el('option', { value: i.address }, this.nameOf(i.address))));
    const from = el('input', { type: 'date', id: 'wa-x-from', class: 'wa-date', 'aria-label': 'From date' });
    const to = el('input', { type: 'date', id: 'wa-x-to', class: 'wa-date', 'aria-label': 'To date' });
    const count = el('p', { class: 'wa-xcount', id: 'wa-x-count', role: 'status', 'aria-live': 'polite' });
    const rateNote = el('p', { class: 'u-help', id: 'wa-x-rate' });
    const cut = el('p', { class: 'u-help' });
    const go = el('button', { type: 'button', class: 'u-btn accent', id: 'wa-x-go' }, 'Download CSV');
    const ymd = (ms: number) => new Date(ms + this.tz() * 60_000).toISOString().slice(0, 10);
    const range = () => ({ from: from.value ? this.localDayStart(from.value) : undefined, to: to.value ? this.localDayStart(to.value) + DAY - 1 : undefined });
    const rate = (): ExportRate | undefined => {
      const r = this.rateInfo();
      return r && isFiat(r.currency) ? { currency: r.currency, priceE8: r.priceE8, source: r.source } : undefined;
    };
    const update = () => {
      const r = range();
      const sources = this.exportSources(scope.value);
      const n = selectRecords(sources, { ...(r.from !== undefined ? { from: r.from } : {}), ...(r.to !== undefined ? { to: r.to } : {}), now }).length;
      count.textContent = n === 0 ? 'No transactions in this range.' : `${n} ${n === 1 ? 'transaction' : 'transactions'} in this range.`;
      go.disabled = n === 0;
      cut.textContent = sources.some((s) => { const sm = this.results.get(s.address)?.summary; return sm && !sm.complete; }) ? 'Some addresses have more history than was read (the latest 500 transactions), so older ones are not in the file.' : '';
    };
    const chip = (text: string, id: string, f: () => [string, string]) => el('button', { type: 'button', class: 'u-btn alt sm wa-chipbtn', id, onclick: () => { const [a, b] = f(); from.value = a; to.value = b; update(); } }, text);
    const year = new Date(now + this.tz() * 60_000).getUTCFullYear();
    const quick = el('div', { class: 'wa-quick' },
      chip('This year', 'wa-x-thisyear', () => [`${year}-01-01`, ymd(now)]),
      chip('Last year', 'wa-x-lastyear', () => [`${year - 1}-01-01`, `${year - 1}-12-31`]),
      chip('Last 30 days', 'wa-x-30', () => [ymd(now - 30 * DAY), ymd(now)]),
      chip('All time', 'wa-x-all', () => ['', '']),
    );
    const r0 = rate();
    rateNote.textContent = r0
      ? `Values in ${r0.currency} use today's rate (${CURRENCY_SYMBOL[r0.currency as keyof typeof CURRENCY_SYMBOL]}${formatScaled(r0.priceE8, 8, 2)} per DOGE, ${r0.source.toLowerCase()}) and are labelled "at export-time rate" in the file, because past prices are not available here.`
      : 'The file has amounts in DOGE. Choose a currency in Advanced to add a value column at the export-time rate.';
    scope.addEventListener('change', update);
    from.addEventListener('change', update);
    to.addEventListener('change', update);
    go.addEventListener('click', () => {
      const r = range();
      const rt = rate();
      const csv = toCsv(this.exportSources(scope.value), { ...(r.from !== undefined ? { from: r.from } : {}), ...(r.to !== undefined ? { to: r.to } : {}), now, tzOffsetMin: this.tz(), ...(rt ? { rate: rt } : {}) });
      downloadText(exportFileName(r.from, r.to, now), csv);
      m.body.querySelector('#wa-x-done')?.remove();
      m.body.append(el('p', { class: 'u-ok', id: 'wa-x-done', role: 'status' }, 'File downloaded.'));
      this.say('The CSV file was downloaded.');
    });
    m.body.append(
      el('label', { for: 'wa-x-scope' }, 'Addresses'),
      scope,
      el('div', { class: 'wa-xdates' }, el('div', {}, el('label', { for: 'wa-x-from' }, 'From'), from), el('div', {}, el('label', { for: 'wa-x-to' }, 'To'), to)),
      quick,
      count,
      el('p', { class: 'u-help' }, 'One row per transaction and address: date and time (UTC and local), address, name, direction, amount, fee where the server reports it, running balance, confirmations and transaction id. Leave the dates empty for everything.'),
      rateNote,
      cut,
    );
    m.foot.append(el('button', { type: 'button', class: 'u-btn alt', onclick: () => m.close() }, 'Close'), go);
    update();
    m.open(opener);
  }

  /* ---------- settings ---------- */

  openSettings(opener: Element): void {
    const m = this.settings;
    clear(m.body);
    clear(m.foot);
    const demo = this.demo;
    const group = (title: string, ...kids: (Node | null)[]) => el('div', { class: 'ap-sgroup' }, el('h4', {}, title), ...kids);

    // Servers
    const srvList = el('ul', { class: 'wa-srvlist', id: 'wa-srvlist' });
    const drawServers = () => {
      clear(srvList);
      if (demo) {
        srvList.append(el('li', { class: 'u-help' }, 'The demo uses two simulated servers.'));
        return;
      }
      if (this.cfg.servers.length === 0) srvList.append(el('li', { class: 'u-help' }, this.cfg.freeService ? 'No server of your own. Main network addresses are read through the free service above.' : 'No server yet. Without one, saved data is shown and nothing new is read.'));
      for (const s of this.cfg.servers) {
        srvList.append(el('li', { class: 'u-set' }, el('div', {}, el('b', { class: 'wa-mono' }, hostOf(s.url)), el('small', {}, netLabel(s.network))),
          el('button', { type: 'button', class: 'u-btn alt sm', 'aria-label': 'Remove server ' + hostOf(s.url), onclick: () => { this.cfg = { ...this.cfg, servers: this.cfg.servers.filter((x) => x !== s) }; this.persist(); drawServers(); this.renderAll(); } }, 'Remove')));
      }
    };
    const srvIn = el('input', { type: 'text', id: 'wa-s-server', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'https://your-server.example.com', disabled: demo });
    const srvState = el('p', { class: 'u-help', id: 'wa-s-server-state', role: 'status', 'aria-live': 'polite' });
    const comm = el('div', { id: 'wa-comm' });
    const useServer = async (url: string): Promise<boolean> => {
      const v = validateServerUrl(url);
      clear(srvState);
      if (!v.ok) { srvState.append(el('span', { class: 'u-bad' }, v.reason)); return false; }
      if (this.cfg.servers.some((s) => s.url === v.url)) { srvState.append(el('span', { class: 'u-ok' }, 'Already in your list.')); return true; }
      if (this.cfg.servers.length >= MAX_SERVERS) { srvState.append(el('span', { class: 'u-bad' }, `You can use up to ${MAX_SERVERS} servers.`)); return false; }
      srvState.append('Checking…');
      const r = await checkServer(this.makeSource(v.url));
      clear(srvState);
      if (!r.ok) { srvState.append(el('span', { class: 'u-bad' }, r.reason)); return false; }
      const net = this.network();
      if (net && r.network !== net) { srvState.append(el('span', { class: 'u-bad' }, serverFailure('WRONG_NETWORK', r.network, net))); return false; }
      this.cfg = { ...this.cfg, servers: [...this.cfg.servers, { url: v.url, network: r.network }] };
      this.persist();
      srvState.append(el('span', { class: 'u-ok' }, `Connected. This is a ${netLabel(r.network)} server.`));
      srvIn.value = '';
      drawServers();
      this.renderAll();
      void this.refresh(false);
      return true;
    };
    srvIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') void useServer(srvIn.value); });
    const commBtn = el('button', { type: 'button', class: 'u-btn alt sm', id: 'wa-s-community', disabled: demo, onclick: () => {
      const net = this.network();
      renderCommunityRows(comm, COMMUNITY_SERVERS.filter((x) => !net || x.network === net), async (c) => {
        const r = await checkServer(this.makeSource(c.url));
        return r.ok ? (r.network === c.network ? { ok: true } : { ok: false, reason: serverFailure('WRONG_NETWORK', r.network, c.network) }) : r;
      }, (c) => void useServer(c.url));
    } }, 'Check community servers');
    drawServers();
    const freeHost = el('div', { id: 'wa-free' });
    const drawFree = () => {
      clear(freeHost);
      if (demo) return;
      const net = this.network();
      if (net === 'testnet') {
        freeHost.append(el('p', { class: 'u-help', id: 'wa-free-none' }, 'There is no free public service for the test network. Add your own server.'));
        return;
      }
      const inUse = this.usingPublic() || this.cfg.servers.some((x) => isPublicService(x.url));
      freeHost.append(publicServiceRow({
        id: 'wa-s-free',
        inUse,
        probe: this.list.length > 0,
        check: async () => {
          const r = await checkServer(this.publicSource() as unknown as ChainSource);
          return r.ok ? { ok: true } : r;
        },
        use: () => {
          const own = this.cfg.servers.some((x) => x.network === 'mainnet');
          // With a server of your own, the free service becomes a second server, so disagreements show.
          this.cfg = own && this.cfg.servers.length < MAX_SERVERS ? { ...this.cfg, freeService: true, servers: [...this.cfg.servers, { url: PUBLIC_SERVICE_URL, network: 'mainnet' }] } : { ...this.cfg, freeService: true };
          this.persist();
          drawFree();
          drawServers();
          this.renderAll();
          void this.refresh(false);
        },
        stop: () => {
          this.cfg = { ...this.cfg, freeService: false, servers: this.cfg.servers.filter((x) => !isPublicService(x.url)) };
          this.persist();
          drawFree();
          drawServers();
          this.renderAll();
        },
        budget: () => budgetLine(this.publicSource().budget().blockcypher, this.now()),
      }));
    };
    drawFree();

    // Currency and rate
    const rateWrap = el('div', { id: 'wa-s-rate' });
    const curSel = el('select', { id: 'wa-s-cur', 'aria-label': 'Currency', disabled: demo });
    for (const c of ['DOGE', ...FIAT_CURRENCIES] as Currency[]) curSel.append(el('option', { value: c, selected: c === (demo ? 'USD' : this.cfg.currency) }, CURRENCY_LABEL[c]));
    const drawRate = () => {
      clear(rateWrap);
      const c = this.cfg.currency;
      if (demo) { rateWrap.append(el('p', { class: 'u-help' }, 'The demo shows US dollars at a fixed simulated rate of 1 DOGE = $0.08.')); return; }
      if (!isFiat(c)) { rateWrap.append(el('p', { class: 'u-help' }, 'DOGE only: no exchange rate is asked for.')); return; }
      const r = this.rateInfo();
      const mv = this.cfg.manualRates[c];
      rateWrap.append(...rateControls({
        id: 'wa-s',
        currency: c,
        line: r ? `1 DOGE = ${CURRENCY_SYMBOL[c]}${formatScaled(r.priceE8, 8, 2)} · ${this.rateLabel()}` : 'No live rate yet.',
        manualText: mv ? formatScaled(BigInt(mv), 8, 2) : '',
        refresh: async () => {
          const ok = this.feed.canRefresh() ? await this.feed.refresh() : null;
          if (ok) this.deps.store.saveRates(this.feed.all());
          this.renderAll();
          drawRate();
          return ok;
        },
        setManual: (p) => {
          const rest = { ...this.cfg.manualRates };
          if (p === null) delete rest[c];
          else rest[c] = p;
          this.cfg = { ...this.cfg, manualRates: rest };
          this.persist();
          this.renderAll();
          drawRate();
        },
        source: 'Live rates come from CoinGecko, which learns your browser asked for a price (not which addresses you watch).',
      }));
    };
    this.settingsRate = drawRate;
    curSel.addEventListener('change', () => {
      this.cfg = { ...this.cfg, currency: curSel.value as Currency };
      this.persist();
      drawRate();
      this.renderAll();
      void this.refreshRate();
    });
    drawRate();

    // Explorer
    const exIn = el('input', { type: 'text', id: 'wa-s-explorer', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: DEFAULT_EXPLORER, value: this.cfg.explorer });
    const exState = el('p', { class: 'u-help', id: 'wa-s-explorer-state', role: 'status', 'aria-live': 'polite' });
    exIn.addEventListener('input', () => {
      clear(exState);
      const v = validateExplorer(exIn.value);
      if (!v.ok) { exState.append(el('span', { class: 'u-bad' }, v.reason + ' The old link stays in use.')); return; }
      this.cfg = { ...this.cfg, explorer: v.url };
      this.persist();
      exState.append(el('span', { class: 'u-ok' }, 'Saved'));
      this.renderAll();
    });
    const exTest = el('input', { type: 'text', id: 'wa-s-explorer-test', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'Optional, e.g. https://testnet-explorer.example/tx/{txid}', value: this.cfg.explorerTestnet });
    const exTestState = el('p', { class: 'u-help', role: 'status', 'aria-live': 'polite' });
    exTest.addEventListener('input', () => {
      clear(exTestState);
      const t = exTest.value.trim();
      if (t === '') { this.cfg = { ...this.cfg, explorerTestnet: '' }; this.persist(); this.renderAll(); return; }
      const v = validateExplorer(t);
      if (!v.ok) { exTestState.append(el('span', { class: 'u-bad' }, v.reason)); return; }
      this.cfg = { ...this.cfg, explorerTestnet: v.url };
      this.persist();
      exTestState.append(el('span', { class: 'u-ok' }, 'Saved'));
      this.renderAll();
    });

    // Interval and theme
    const intSel = el('select', { id: 'wa-s-interval', 'aria-label': 'Refresh interval' });
    for (const s of INTERVALS) intSel.append(el('option', { value: String(s), selected: s === this.cfg.intervalSec }, s === 0 ? 'Only when I press Refresh' : s === 60 ? 'Every minute' : `Every ${s / 60} minutes`));
    const planLine = el('p', { class: 'u-help wa-plan', id: 'wa-s-plan', role: 'status', 'aria-live': 'polite' });
    const drawPlan = (): void => { planLine.textContent = planText(this.list.length, refreshPlan(this.list.length, this.cfg.intervalSec, this.usingPublic()), this.usingPublic()); };
    drawPlan();
    intSel.addEventListener('change', () => { this.cfg = { ...this.cfg, intervalSec: Number(intSel.value) as IntervalSec }; this.persist(); drawPlan(); });
    const alertSel = el('select', { id: 'wa-s-alerts', 'aria-labelledby': 'wa-s-alerts-l' });
    const ALERT_TEXT: Record<Alerts, string> = { off: 'Highlight only', sound: 'Highlight and a short sound', notify: 'Sound and a notification' };
    for (const a of ALERTS) alertSel.append(el('option', { value: a, selected: a === this.cfg.alerts }, ALERT_TEXT[a]));
    const alertState = el('p', { class: 'u-help', id: 'wa-s-alerts-state', role: 'status', 'aria-live': 'polite' });
    const alertHelp = (): void => {
      alertState.textContent = this.cfg.alerts === 'notify'
        ? 'Watch keeps checking while this tab is in the background and shows a notification for each new payment. Keep the tab open.'
        : this.cfg.alerts === 'sound' ? 'A short chime when a refresh finds a new payment.' : 'New payments are marked New. Nothing plays.';
    };
    alertHelp();
    alertSel.addEventListener('change', async () => {
      const want = alertSel.value as Alerts;
      if (want === 'notify') {
        if (typeof Notification === 'undefined') {
          alertSel.value = 'sound';
          this.cfg = { ...this.cfg, alerts: 'sound' };
          this.persist();
          alertState.textContent = 'This browser cannot show notifications here. Sound is on instead.';
          return;
        }
        alertState.textContent = 'Your browser will ask once whether this page may show notifications.';
        let perm = Notification.permission;
        if (perm === 'default') {
          try { perm = await Notification.requestPermission(); } catch { perm = 'denied'; }
        }
        if (perm !== 'granted') {
          alertSel.value = 'sound';
          this.cfg = { ...this.cfg, alerts: 'sound' };
          this.persist();
          alertState.textContent = 'Notifications are not allowed for this page, so sound is on instead. You can allow them in the site settings of your browser.';
          return;
        }
      }
      this.cfg = { ...this.cfg, alerts: want };
      this.persist();
      if (want !== 'off') chime();
      alertHelp();
    });
    const theme = el('input', { type: 'checkbox', class: 'u-switch', id: 'wa-s-dark', role: 'switch', 'aria-labelledby': 'wa-s-dark-l' });
    theme.checked = this.cfg.theme === 'dark';
    theme.addEventListener('change', () => {
      this.cfg = { ...this.cfg, theme: theme.checked ? 'dark' : 'light' };
      this.persist();
      this.app.dataset.theme = this.cfg.theme;
      this.deps.onTheme?.(this.cfg.theme);
    });

    // List and erase
    const listState = el('p', { class: 'u-help', role: 'status', 'aria-live': 'polite' });
    const eraseState = el('p', { class: 'u-help', id: 'wa-s-erase-state', role: 'status', 'aria-live': 'polite' });

    m.body.append(
      group('Servers',
        el('p', { class: 'u-help wa-first' }, 'Balances come from a free public service until you add your own server. With two servers, Watch shows both when they disagree.'),
        freeHost,
        srvList,
        el('label', { for: 'wa-s-server' }, 'Your server'),
        el('div', { class: 'u-row ap-nowrap' }, srvIn, el('button', { type: 'button', class: 'u-btn sm', id: 'wa-s-add', disabled: demo, onclick: () => void useServer(srvIn.value) }, 'Check and use')),
        srvState,
        el('div', { class: 'u-row' }, commBtn),
        comm,
      ),
      group('Addresses',
        el('div', { class: 'u-row' },
          el('button', { type: 'button', class: 'u-btn alt sm', id: 'wa-s-addrs', disabled: demo, onclick: () => { m.close(); this.openAdd(opener); } }, 'Add addresses and names'),
          el('button', { type: 'button', class: 'u-btn alt sm', id: 'wa-export-btn', disabled: this.items().length === 0, onclick: () => { m.close(); this.openExport(opener); } }, 'Export CSV'),
        ),
      ),
      group('Currency', el('label', { for: 'wa-s-cur' }, 'Show values in'), curSel, rateWrap),
      group('Block explorer',
        el('label', { for: 'wa-s-explorer' }, 'Link for main network transactions and addresses'),
        exIn,
        exState,
        el('p', { class: 'u-help' }, 'A site address such as https://dogechain.com/ works. For another layout use {txid} and {address}, for example https://example.org/tx/{txid}.'),
        el('label', { for: 'wa-s-explorer-test' }, 'Test network explorer (optional)'),
        exTest,
        exTestState,
      ),
      group('Refresh and appearance',
        el('div', { class: 'u-set' }, el('div', {}, el('b', {}, 'Refresh while this tab is open'), el('small', {}, 'Paused when the tab is hidden, unless notifications are on')), intSel),
        planLine,
        el('div', { class: 'u-set' }, el('div', { id: 'wa-s-alerts-l' }, el('b', {}, 'New payments'), el('small', {}, 'Marked New until you have seen them')), alertSel),
        alertState,
        el('div', { class: 'u-set' }, el('div', { id: 'wa-s-dark-l' }, el('b', {}, 'Dark theme'), el('small', {}, 'Easier on the eyes at night')), theme),
      ),
      group('Your list',
        el('p', { class: 'u-help wa-first' }, 'Save your addresses and names as a small file, or load one. The file holds addresses only.'),
        el('div', { class: 'u-row' },
          el('button', { type: 'button', class: 'u-btn alt sm', id: 'wa-s-export-list', disabled: demo || this.list.length === 0, onclick: () => { downloadText('dogejs-watch-list.json', exportListJson(this.list, this.network(), this.now()), 'application/json'); clear(listState); listState.append(el('span', { class: 'u-ok' }, 'List downloaded.')); } }, 'Export list (JSON)'),
          el('button', { type: 'button', class: 'u-btn alt sm', id: 'wa-s-import-list', disabled: demo, onclick: () => { m.close(); this.pickImportFile(); } }, 'Import list'),
        ),
        listState,
      ),
      group('Erase',
        el('p', { class: 'u-help wa-first' }, 'Removes your list, names, settings, saved history and saved rates from this browser. Nothing is kept anywhere else.'),
        el('div', { class: 'u-row' }, el('button', { type: 'button', class: 'u-btn alt sm', id: 'wa-s-erase', disabled: demo, onclick: (e) => {
          this.ask('Erase everything?', 'This deletes the list, settings and saved data of this page from this browser. Export your list first if you want to keep it.', 'Erase everything', e.currentTarget as Element, () => this.eraseAll(eraseState)); } }, 'Erase everything stored by this page')),
        eraseState,
      ),
    );
    if (demo) m.body.prepend(el('p', { class: 'ap-notice', role: 'note' }, 'Demo: changes here are not saved.'));
    m.foot.append(el('button', { type: 'button', class: 'u-btn sm', id: 'wa-s-done', onclick: () => m.close() }, 'Done'));
    m.dialog.addEventListener('close', () => { this.settingsRate = undefined; }, { once: true });
    m.open(opener);
  }

  private eraseAll(note: HTMLElement): void {
    const ok = this.deps.store.eraseAll();
    this.list = [];
    this.cache = new Map();
    this.results = new Map();
    this.cfg = { ...DEFAULT_CONFIG, servers: [], manualRates: {} };
    this.handleCache.clear();
    this.feed = new RateFeed(this.deps.fetchFn, this.deps.now);
    this.lastRefresh = 0;
    this.seen = null;
    this.freshIds.clear();
    this.freshSum = 0n;
    this.view = { kind: 'dash' };
    history.replaceState(null, '', location.pathname + location.search);
    this.deps.onTheme?.('light');
    this.renderAll();
    this.settings.close();
    this.showNotice(ok ? 'Everything this page stored was erased from this browser.' : 'The page was reset, but this browser would not let it delete some saved data. Clear site data in your browser settings.', !ok);
    void note;
  }

  /** For tests and the page's debug hook. */
  get isDemo(): boolean {
    return this.demo;
  }
  get lastNotice(): string {
    return this.notice;
  }
}


/** A short two-note chime made in the browser (no sound file). Quiet, and silent where audio is not allowed yet. */
function chime(): void {
  try {
    const AC = (globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const t0 = ctx.currentTime;
    for (const [i, f] of [[0, 880], [1, 1318.5]] as const) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + i * 0.16);
      g.gain.linearRampToValueAtTime(0.12, t0 + i * 0.16 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.16 + 0.45);
      o.connect(g).connect(ctx.destination);
      o.start(t0 + i * 0.16);
      o.stop(t0 + i * 0.16 + 0.5);
    }
    setTimeout(() => void ctx.close().catch(() => undefined), 1200);
  } catch {
    /* no audio: the highlight still shows */
  }
}
