// The maker form kit (site file /forms.js): small behaviours for the fx- form system in apps.css, driven only by
// classes and data attributes, so any app page can adopt it without code of its own. It never decides whether a value
// is valid: it reads the page's own message line (`.ap-state` with `.u-ok` / `.u-bad`) and shows it better.
//   .fx-field                      marks is-ok / is-bad from its .ap-state; is-touched after blur, paste or change;
//                                  aria-invalid on the input once touched and bad.
//   .fx-field[data-fx-addr]        when the address is accepted, shows it short (first and last characters strong).
//   [data-fx-paste]                button inside .fx-control: pastes the clipboard into the field (hidden where the
//                                  browser cannot read the clipboard). data-fx-paste-fail: the words if refused.
//   [data-fx-scan]                 button inside .fx-control: reads a QR code with the browser's own decoder (hidden
//                                  where there is none). data-fx-scan-title / -cancel / -none / -nocam: the words.
//   input[data-fx-count]           with maxlength: "{n} left" near the limit (the attribute is the template).
//   [data-fx-badge-for=dialogId]   the gear: a badge with how many sections of that dialog are not at their start values
//                                  (controls marked data-fx-ignore, e.g. filled in by the page itself, do not count).
//   .fx-tabs [data-fx-show]        Form | Preview switch for the closest .fx-split (phones and tablets).
//   .fx-drop                       highlight while a file is dragged over (the file input inside takes the drop).
//   .fx-sec                        is-done when its fields are filled and none is refused.
// toast(text): the short dark pill at the bottom, the same as the other apps.

import { FLOW_EN, readField } from './form-flow.js';

type Ctl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const DONE = 'fxReady';
let okSeq = 0;
/** The words for the check mark, read by screen readers ("Looks good"), from the page's flow strings if it has them. */
function okWord(from: Element): string {
  const node = from.closest('[data-fx-flow]')?.querySelector('script[data-fx-strings]');
  try {
    const o = node?.textContent ? (JSON.parse(node.textContent) as { ok?: string }) : null;
    if (o && typeof o.ok === 'string') return o.ok;
  } catch {
    /* English */
  }
  return FLOW_EN.ok;
}

function ctlOf(field: Element): Ctl | null {
  return field.querySelector<Ctl>('.fx-control input:not([type=file]):not([type=hidden]), .fx-control textarea, .fx-control select, input:not([type=file]):not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, select');
}

/** First and last characters of an address, for a glance check. Returns parts so callers never build HTML. */
export function shortParts(a: string, n = 5): [string, string] | null {
  const v = a.trim();
  if (v.length < n * 2 + 2) return null;
  return [v.slice(0, n), v.slice(-n)];
}

/** "{n} left" when within the last fifth of maxlength (at least 10 characters), else ''. */
export function countText(len: number, max: number, tpl: string): { text: string; cls: '' | 'is-near' | 'is-full' } {
  if (!(max > 0)) return { text: '', cls: '' };
  const left = Math.max(0, max - len);
  if (left > Math.max(10, Math.round(max * 0.2))) return { text: '', cls: '' };
  return { text: (tpl || '{n} left').replace('{n}', String(left)), cls: left === 0 ? 'is-full' : 'is-near' };
}

let toastEl: HTMLElement | null = null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(text: string, ms = 2400): void {
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.className = 'fx-toast';
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');
    document.body.append(toastEl);
  }
  const t = toastEl;
  t.textContent = text;
  requestAnimationFrame(() => t.classList.add('is-in'));
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-in'), ms);
}

function fire(c: Ctl): void {
  c.dispatchEvent(new Event('input', { bubbles: true }));
  c.dispatchEvent(new Event('change', { bubbles: true }));
}

function filled(c: Ctl | null): boolean {
  return !!c && !(c as HTMLInputElement).disabled && c.value.trim() !== '';
}

const syncs = new Set<() => void>();
function syncAll(): void {
  for (const s of syncs) s();
}

function wireField(field: HTMLElement): void {
  if (field.dataset[DONE]) return;
  field.dataset[DONE] = '1';
  const c = ctlOf(field);
  const state = field.querySelector<HTMLElement>('.ap-state');
  const touch = (): void => {
    field.classList.add('is-touched');
    sync();
  };
  let short: HTMLElement | null = null;
  // every typed field gets the green check at its end, and a word for screen readers while it shows
  const ctl = field.querySelector('.fx-control');
  const typed = !!c && !(c instanceof HTMLSelectElement) && !(c instanceof HTMLInputElement && ['range', 'color', 'date', 'number'].includes(c.type));
  if (ctl && typed && !ctl.querySelector('.fx-mark')) {
    const m = document.createElement('span');
    m.className = 'fx-mark';
    m.setAttribute('aria-hidden', 'true');
    ctl.append(m);
  }
  let okNote: HTMLElement | null = null;
  if (c && typed) {
    okNote = document.createElement('span');
    okNote.className = 'ap-sr fx-oknote';
    okNote.id = (c.id || 'fx') + '-fxok' + ++okSeq;
    okNote.hidden = true;
    okNote.textContent = okWord(field);
    field.append(okNote);
  }
  let pause: ReturnType<typeof setTimeout> | undefined;
  function sync(): void {
    const ok = !!state && state.classList.contains('u-ok');
    const bad = !!state && state.classList.contains('u-bad');
    if (bad && c && !c.value && !field.classList.contains('is-touched')) field.classList.add('is-touched'); // e.g. a pasted secret was cleared
    const good = readField(field) === 'ok' && filled(c);
    field.classList.toggle('is-ok', good && (ok || typed));
    field.classList.toggle('is-bad', bad);
    if (c) {
      if (bad && field.classList.contains('is-touched')) c.setAttribute('aria-invalid', 'true');
      else c.removeAttribute('aria-invalid');
      if (okNote) {
        // the page's own line already says it when it is an "ok" line
        const say = field.classList.contains('is-ok') && !ok;
        const ids = (c.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((x) => x && x !== okNote.id);
        if (say) ids.push(okNote.id);
        if (ids.length) c.setAttribute('aria-describedby', ids.join(' '));
        else c.removeAttribute('aria-describedby');
      }
    }
    if (field.hasAttribute('data-fx-addr')) {
      const parts = ok && c ? shortParts(c.value) : null;
      if (parts) {
        if (!short) {
          short = document.createElement('span');
          short.className = 'fx-short';
          short.setAttribute('aria-hidden', 'true');
          field.append(short);
        }
        const [a, b] = parts;
        const key = a + '|' + b;
        if (short.dataset['k'] !== key) {
          short.dataset['k'] = key;
          short.replaceChildren(Object.assign(document.createElement('b'), { textContent: a }), Object.assign(document.createElement('i'), { textContent: '…' }), Object.assign(document.createElement('b'), { textContent: b }));
        }
        short.hidden = false;
      } else if (short) short.hidden = true;
    }
    const sec = field.closest('.fx-sec');
    if (sec) markSection(sec as HTMLElement);
    const msec = field.closest('.fx-msec');
    if (msec) markSection(msec as HTMLElement);
  }
  syncs.add(sync);
  if (c) {
    c.addEventListener('blur', () => {
      if (c.value.trim()) touch();
      else sync();
    });
    c.addEventListener('paste', () => setTimeout(touch, 0));
    if (c instanceof HTMLSelectElement) c.addEventListener('change', touch);
    c.addEventListener('input', () => {
      setTimeout(sync, 0);
      // a calm hint after a pause in typing, never red while the person types
      if (pause) clearTimeout(pause);
      pause = setTimeout(() => {
        if (c.value.trim() && field.classList.contains('is-bad') && document.activeElement === c) touch();
      }, 1600);
    });
  }
  if (state) new MutationObserver(sync).observe(state, { attributes: true, attributeFilter: ['class'], childList: true, characterData: true, subtree: true });
  sync();
}

function markSection(sec: HTMLElement): void {
  const fields = Array.from(sec.querySelectorAll<HTMLElement>('.fx-field'));
  if (!fields.length) return;
  const bad = fields.some((f) => f.classList.contains('is-bad') && filled(ctlOf(f)));
  const good = fields.some((f) => f.classList.contains('is-ok') || (!f.classList.contains('is-bad') && filled(ctlOf(f))));
  sec.classList.toggle('is-done', good && !bad);
}

function wireCount(c: HTMLInputElement | HTMLTextAreaElement): void {
  if (c.dataset[DONE]) return;
  c.dataset[DONE] = '1';
  const max = c.maxLength;
  if (!(max > 0)) return;
  const field = c.closest('.fx-field');
  const host = field?.querySelector('.fx-lab') ?? null;
  const out = document.createElement('span');
  out.className = 'fx-count';
  out.setAttribute('aria-hidden', 'true');
  (host ?? c.parentElement)?.append(out);
  const draw = (): void => {
    const r = countText([...c.value].length, max, c.getAttribute('data-fx-count') ?? '');
    out.textContent = r.text;
    out.className = 'fx-count' + (r.cls ? ' ' + r.cls : '');
  };
  c.addEventListener('input', draw);
  syncs.add(draw);
  draw();
}

function wirePaste(btn: HTMLButtonElement): void {
  if (btn.dataset[DONE]) return;
  btn.dataset[DONE] = '1';
  const c = btn.closest('.fx-control')?.querySelector<HTMLInputElement>('input');
  const can = typeof navigator !== 'undefined' && !!navigator.clipboard && typeof navigator.clipboard.readText === 'function';
  btn.hidden = !c || !can;
  if (!c || !can) return;
  btn.addEventListener('click', async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) return;
      c.value = text.slice(0, c.maxLength > 0 ? c.maxLength : 500);
      fire(c);
      c.closest('.fx-field')?.classList.add('is-touched');
      c.focus();
      syncAll();
    } catch {
      const msg = btn.getAttribute('data-fx-paste-fail');
      if (msg) toast(msg);
      c.focus();
    }
  });
}

type Detector = { detect(src: CanvasImageSource): Promise<Array<{ rawValue: string }>> };
type DetectorCtor = new (o: { formats: string[] }) => Detector;

function wireScan(btn: HTMLButtonElement): void {
  if (btn.dataset[DONE]) return;
  btn.dataset[DONE] = '1';
  const BD = (globalThis as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
  const c = btn.closest('.fx-control')?.querySelector<HTMLInputElement>('input');
  const can = !!BD && !!c && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
  btn.hidden = !can;
  if (!can || !BD || !c) return;
  const words = (k: string, d: string): string => btn.getAttribute('data-fx-scan-' + k) ?? d;
  btn.addEventListener('click', async () => {
    const dlg = document.createElement('dialog');
    dlg.className = 'u-modal';
    dlg.setAttribute('aria-label', words('title', 'Scan'));
    const head = document.createElement('div');
    head.className = 'm-head';
    const h = document.createElement('h3');
    h.textContent = words('title', 'Scan');
    head.append(h);
    const body = document.createElement('div');
    body.className = 'm-body';
    const video = document.createElement('video');
    video.className = 'fx-scan-v';
    video.muted = true;
    video.setAttribute('playsinline', '');
    video.style.cssText = 'width:100%;max-height:60vh;border-radius:14px;background:#000';
    const msg = document.createElement('p');
    msg.className = 'u-help';
    msg.setAttribute('role', 'status');
    body.append(video, msg);
    const foot = document.createElement('div');
    foot.className = 'm-foot';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'u-btn alt sm';
    cancel.textContent = words('cancel', 'Cancel');
    foot.append(cancel);
    dlg.append(head, body, foot);
    (btn.closest('.ui') ?? document.body).append(dlg);
    let alive = true;
    let stream: MediaStream | null = null;
    const stop = (): void => {
      alive = false;
      stream?.getTracks().forEach((t) => t.stop());
      if (dlg.open) dlg.close();
      dlg.remove();
      btn.focus();
    };
    cancel.addEventListener('click', stop);
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      stop();
    });
    dlg.showModal();
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      video.srcObject = stream;
      await video.play();
      const det = new BD({ formats: ['qr_code'] });
      while (alive) {
        const codes = await det.detect(video).catch(() => []);
        const raw = codes[0]?.rawValue;
        if (raw) {
          const v = raw.replace(/^dogecoin:/i, '').split('?')[0]?.trim() ?? '';
          if (/^[1-9A-HJ-NP-Za-km-z]{25,40}$/.test(v)) {
            c.value = v;
            fire(c);
            c.closest('.fx-field')?.classList.add('is-touched');
            stop();
            syncAll();
            return;
          }
          msg.textContent = words('none', '');
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    } catch {
      msg.textContent = words('nocam', '');
    }
  });
}

function controlsOf(dlg: Element): Ctl[] {
  return Array.from(dlg.querySelectorAll<Ctl>('input:not([type=file]):not([type=hidden]):not([data-fx-ignore]), textarea:not([data-fx-ignore]), select:not([data-fx-ignore])'));
}
function valueOf(c: Ctl): string {
  if (c instanceof HTMLInputElement && (c.type === 'checkbox' || c.type === 'radio')) return c.checked ? '1' : '0';
  return c.value.trim();
}

function wireBadge(btn: HTMLElement): void {
  if (btn.dataset[DONE]) return;
  btn.dataset[DONE] = '1';
  const dlg = document.getElementById(btn.getAttribute('data-fx-badge-for') ?? '');
  if (!dlg) return;
  const start = new Map<Ctl, string>(controlsOf(dlg).map((c) => [c, valueOf(c)]));
  const tracked = Array.from(dlg.querySelectorAll<HTMLElement>('[data-fx-track]'));
  let badge = btn.querySelector<HTMLElement>('.fx-badge');
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'fx-badge';
    btn.append(badge);
  }
  const b = badge;
  const tpl = btn.getAttribute('data-fx-badge-label') ?? '{n}';
  const draw = (): void => {
    const groups = Array.from(dlg.querySelectorAll<HTMLElement>('.fx-msec'));
    const changed = (scope: Element): boolean =>
      controlsOf(scope).some((c) => start.has(c) && valueOf(c) !== start.get(c)) || tracked.some((t) => scope.contains(t) && t.childElementCount > 0);
    const n = groups.length ? groups.filter(changed).length : controlsOf(dlg).filter((c) => valueOf(c) !== start.get(c)).length;
    b.hidden = n === 0;
    b.replaceChildren(String(n));
    if (n) {
      const sr = document.createElement('span');
      sr.className = 'ap-sr';
      sr.textContent = ' ' + tpl.replace('{n}', String(n));
      b.append(sr);
    }
  };
  syncs.add(draw);
  dlg.addEventListener('close', draw);
  draw();
}

function wireTabs(tabs: HTMLElement): void {
  if (tabs.dataset[DONE]) return;
  tabs.dataset[DONE] = '1';
  const split = tabs.closest<HTMLElement>('.fx-split');
  if (!split) return;
  const btns = Array.from(tabs.querySelectorAll<HTMLButtonElement>('[data-fx-show]'));
  const show = (v: string, scroll: boolean): void => {
    split.setAttribute('data-fx-view', v);
    for (const b of btns) b.setAttribute('aria-pressed', String(b.getAttribute('data-fx-show') === v));
    if (scroll) {
      const top = tabs.getBoundingClientRect().top;
      if (top < 0) tabs.scrollIntoView({ block: 'start' });
    }
  };
  for (const b of btns) b.addEventListener('click', () => show(b.getAttribute('data-fx-show') ?? 'form', true));
  show(split.getAttribute('data-fx-view') ?? 'form', false);
}

function wireDrop(zone: HTMLElement): void {
  if (zone.dataset[DONE]) return;
  zone.dataset[DONE] = '1';
  let depth = 0;
  zone.addEventListener('dragenter', () => {
    depth++;
    zone.classList.add('is-over');
  });
  zone.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (!depth) zone.classList.remove('is-over');
  });
  zone.addEventListener('drop', () => {
    depth = 0;
    zone.classList.remove('is-over');
  });
}

let docWired = false;
/** Enhances everything under `root` that uses the fx- classes. Safe to call more than once. */
export function enhanceForms(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('.fx-field').forEach(wireField);
  root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input[data-fx-count], textarea[data-fx-count]').forEach(wireCount);
  root.querySelectorAll<HTMLButtonElement>('[data-fx-paste]').forEach(wirePaste);
  root.querySelectorAll<HTMLButtonElement>('[data-fx-scan]').forEach(wireScan);
  root.querySelectorAll<HTMLElement>('[data-fx-badge-for]').forEach(wireBadge);
  root.querySelectorAll<HTMLElement>('.fx-tabs').forEach(wireTabs);
  root.querySelectorAll<HTMLElement>('.fx-drop').forEach(wireDrop);
  root.querySelectorAll<HTMLElement>('.fx-sec, .fx-msec').forEach(markSection);
  if (!docWired && typeof document !== 'undefined') {
    docWired = true;
    // values the page sets by itself (Edit from My pages, Start again) fire no events: look again after any action
    const later = (): void => void setTimeout(syncAll, 0);
    document.addEventListener('click', later, true);
    document.addEventListener('input', later, true);
    document.addEventListener('change', later, true);
  }
}
