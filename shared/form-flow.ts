// The maker "Simple | Advanced" modes (site file /forms.js, with shared/form-kit.ts). Driven by data attributes on the
// page's own form, so both modes use the very same fields: Simple shows them one at a time, Advanced shows them all.
// Nothing here decides what a page makes; the page's own code builds the result from the same inputs either way.
//
//   [data-fx-flow="name"]            the root (usually <main>). Its attributes:
//     data-fx-go="id"                the page's main button; the last Next presses it.
//     data-fx-done="id id"           what the finish shows (the "ready" panel). Hidden during the Simple steps.
//     data-fx-done-on="show"         the finish starts as soon as that element appears (no Next on the last step).
//     data-fx-party="id"             celebrate when this appears (default: when the finish starts).
//     data-fx-inline="dialogId"      a "More options" dialog whose sections are shown in the form instead
//                                    (into [data-fx-more="dialogId"]); its gear is no longer needed.
//     data-fx-doge="src"             the Doge picture that asks the questions.
//     data-fx-finish="Show my code"  words for the last Next when there is no main button.
//     data-fx-edit="id"                the page's own Edit button (pressed by "Change my answers").
//     data-fx-bypass="#sel"          while this element is shown, the page is used as in Advanced (e.g. a check link).
//   A page that fills the form itself (Edit from its saved list) fires `fx:filled` on document.
//   [data-fx-stage]                  the card the steps live in (default: the first .fx-card).
//   [data-fx-modebar]                where the Simple | Advanced switch goes (default: the top of the root).
//   [data-fx-step]                   one question: data-fx-ask (Doge's words), data-fx-yay (reaction), data-fx-optional
//                                    (may be skipped), data-fx-when="choice=value", data-fx-need="css" (valid when it
//                                    matches), data-fx-nonext (the step's own button moves on).
//   [data-fx-choice="key"]           large cards: buttons [data-fx-pick="value"] (+ data-fx-clear="id id" empties fields;
//                                    data-fx-derive="id" on the group: picked "yes" when that field has a value).
//   select[data-fx-chips]            chips in Simple, the select in Advanced.   select[data-fx-cards]: cards in both.
//   input[type=range][data-fx-chips="A|B|C"]  chips for each stop (Simple).
//   .fx-adv-only / .fx-simple-only   shown in one mode only.
// Strings: English below; a page can give its own in <script type="application/json" data-fx-strings>.

export type Mode = 'simple' | 'advanced';
export const MODE_KEY = 'dogejs.forms.mode';
export type FieldState = 'ok' | 'bad' | 'empty' | 'idle';

export const FLOW_EN = {
  modeLabel: 'How to fill this in',
  simple: 'Simple',
  advanced: 'Advanced',
  next: 'Next',
  back: 'Back',
  skip: 'Skip',
  finish: 'Done',
  step: 'Step {n} of {total}',
  count: '{n} of {total}',
  progress: 'Progress',
  ok: 'Looks good',
  more: 'Want to add more?',
  moreGo: 'Switch to Advanced',
  change: 'Change my answers',
  fixAdv: 'One of the extra settings needs a look.',
  yays: 'Wow. Such good.|Much nice!|Very correct. Wow.|Excellent, fren.|So valid. Amaze.',
  ready: 'Done!',
  readySay: 'All done. Much proud. Wow.',
};
export type FlowStrings = typeof FLOW_EN;

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void };

/** The mode chosen on this device (shared by every maker); Simple for anyone who has not chosen. */
export function readMode(store: Store | null | undefined): Mode {
  try {
    return store?.getItem(MODE_KEY) === 'advanced' ? 'advanced' : 'simple';
  } catch {
    return 'simple';
  }
}
export function writeMode(store: Store | null | undefined, m: Mode): void {
  try {
    store?.setItem(MODE_KEY, m);
  } catch {
    /* storage blocked: the choice lasts until the page closes */
  }
}

/**
 * One field's state from what the page shows. The page decides (its message line carries u-ok / u-bad); a field the
 * page does not judge counts as fine once it has something in it, except an address-like field (strict), which
 * needs the page's own "ok".
 */
export function fieldState(f: { value: string; mark: 'ok' | 'bad' | ''; strict?: boolean; judged?: boolean }): FieldState {
  const has = f.value.trim() !== '';
  if (f.mark === 'bad') return has || f.judged ? 'bad' : 'empty';
  if (!has) return 'empty';
  if (f.mark === 'ok') return 'ok';
  return f.strict ? 'idle' : 'ok';
}

export type StepInfo = {
  optional: boolean;
  fields: Array<{ state: FieldState; optional: boolean }>;
  choice?: string | null; // a choice step: the picked value (null: none yet)
  need?: boolean; // a data-fx-need step: does the selector match
};

/** Can the person move on from this step? */
export function stepValid(s: StepInfo): boolean {
  if (s.choice !== undefined) return s.choice !== null;
  if (s.need === false) return false;
  for (const f of s.fields) {
    if (f.state === 'bad') return false;
    if (!s.optional && !f.optional && f.state !== 'ok') return false;
  }
  return true;
}
/** An optional step with nothing typed in: the Next button says Skip. */
export function stepSkippable(s: StepInfo): boolean {
  return s.optional && s.fields.length > 0 && s.fields.every((f) => f.state === 'empty');
}

/** data-fx-when="goal=yes": shown while that choice is unpicked (so the count does not shrink early) or matches. */
export function whenOk(when: string | null | undefined, choices: Record<string, string | null>): boolean {
  if (!when) return true;
  return when.split(/\s+/).filter(Boolean).every((part) => {
    const [k, v] = part.split('=');
    const got = choices[k ?? ''];
    return got === null || got === undefined || got === v;
  });
}

/** Indexes of the steps in use, in order. */
export function activeSteps(whens: Array<string | null>, choices: Record<string, string | null>): number[] {
  const out: number[] = [];
  whens.forEach((w, i) => {
    if (whenOk(w, choices)) out.push(i);
  });
  return out;
}
export function nextOf(cur: number, active: number[]): number {
  return active.find((i) => i > cur) ?? -1;
}
export function prevOf(cur: number, active: number[]): number {
  let p = -1;
  for (const i of active) if (i < cur) p = i;
  return p;
}
/** Where to start: the saved step, but never past the first step that still needs an answer. */
export function startAt(saved: number, active: number[], valid: (i: number) => boolean): number {
  if (!active.length) return -1;
  const firstOpen = active.find((i) => !valid(i));
  const want = active.includes(saved) ? saved : (active[0] as number);
  if (firstOpen === undefined) return want;
  return Math.min(want, firstOpen);
}
export function fill(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
/** How full the green bar is, 0..100: steps behind, plus this one once it is answered. */
export function progressPct(pos: number, total: number, valid: boolean, done: boolean): number {
  if (done || total <= 0) return 100;
  return Math.round(((pos + (valid ? 1 : 0)) / (total + 1)) * 100);
}

/* ------------------------------------------------------------------ DOM ------------------------------------------ */

type Ctl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const visible = (e: Element | null): boolean => !!e && !(e as HTMLElement).hidden && !e.closest('[hidden]');

function controlOf(field: Element): Ctl | null {
  return field.querySelector<Ctl>('.fx-control input:not([type=file]):not([type=hidden]):not([type=checkbox]):not([type=radio]), .fx-control textarea, .fx-control select, input:not([type=file]):not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, select');
}

/** State of an .fx-field as the page shows it now (used by the form kit for the green check, too). */
export function readField(field: Element): FieldState {
  const c = controlOf(field);
  if (!c || (c as HTMLInputElement).disabled) return 'empty';
  const st = field.querySelector('.ap-state');
  const mark = st?.classList.contains('u-ok') ? 'ok' : st?.classList.contains('u-bad') ? 'bad' : '';
  if (c instanceof HTMLSelectElement || (c instanceof HTMLInputElement && ['range', 'color', 'date', 'number'].includes(c.type))) {
    if (mark === 'bad' || (c instanceof HTMLInputElement && c.validity && !c.validity.valid)) return 'bad';
    return c.value.trim() ? 'ok' : 'empty';
  }
  return fieldState({ value: c.value, mark, strict: field.hasAttribute('data-fx-addr') || field.hasAttribute('data-fx-strict'), judged: field.classList.contains('is-touched') });
}

/** A value inside a quoted attribute selector. */
const qv = (v: string): string => v.replace(/["\\]/g, '\\$&');

function strings(root: Element): FlowStrings {
  const s = { ...FLOW_EN };
  const node = root.querySelector('script[data-fx-strings]');
  if (node?.textContent) {
    try {
      const o = JSON.parse(node.textContent) as Partial<FlowStrings>;
      for (const k of Object.keys(s) as Array<keyof FlowStrings>) if (typeof o[k] === 'string') s[k] = o[k] as string;
    } catch {
      /* keep English */
    }
  }
  return s;
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function fire(c: Element): void {
  c.dispatchEvent(new Event('input', { bubbles: true }));
  c.dispatchEvent(new Event('change', { bubbles: true }));
}
function reduced(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
function storage(kind: 'local' | 'session'): Storage | null {
  try {
    return kind === 'local' ? localStorage : sessionStorage;
  } catch {
    return null;
  }
}

/** A radiogroup of buttons with one tab stop and arrow keys, the same for chips, cards and the mode switch. */
function radioGroup(group: HTMLElement, buttons: HTMLButtonElement[], pick: (b: HTMLButtonElement) => void): void {
  group.setAttribute('role', 'radiogroup');
  for (const b of buttons) {
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => pick(b));
  }
  group.addEventListener('keydown', (e) => {
    const d = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[e.key];
    if (!d) return;
    const live = buttons.filter((b) => !b.hidden && !b.disabled);
    const i = live.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    const n = live[(i + d + live.length) % live.length] as HTMLButtonElement;
    n.focus();
    pick(n);
  });
}
function markGroup(buttons: HTMLButtonElement[], on: HTMLButtonElement | null): void {
  for (const b of buttons) {
    b.setAttribute('aria-checked', String(b === on));
    b.tabIndex = b === on || (!on && b === buttons[0]) ? 0 : -1;
  }
}

/** Chips or cards for a <select> or a range: they set the control and fire its events, so the page sees a normal change. */
function pickerFor(c: HTMLSelectElement | HTMLInputElement, look: 'chips' | 'cards'): HTMLElement {
  const wrap = h('div', look === 'chips' ? 'fx-chips' : 'fx-cards fx-cards-sel');
  const lab = c.id ? document.querySelector(`label[for="${qv(c.id)}"]`) : null;
  const name = c.getAttribute('aria-label') || lab?.textContent?.trim() || '';
  if (name) wrap.setAttribute('aria-label', name);
  let opts: Array<{ v: string; t: string; i?: string; sub?: string }>;
  if (c instanceof HTMLSelectElement) {
    opts = Array.from(c.options).map((o) => ({ v: o.value, t: o.textContent?.trim() ?? o.value, i: o.dataset['i'], sub: o.dataset['sub'] }));
  } else {
    const names = (c.getAttribute('data-fx-chips') || c.getAttribute('data-fx-cards') || '').split('|');
    const min = Number(c.min || 0);
    const step = Number(c.step || 1);
    opts = names.map((t, k) => ({ v: String(min + k * step), t }));
  }
  const buttons = opts.map((o) => {
    const b = h('button', look === 'chips' ? 'fx-chip' : 'fx-pick');
    b.dataset['v'] = o.v;
    if (o.i) b.dataset['i'] = o.i;
    if (look === 'cards') {
      b.append(h('b', '', o.t));
      if (o.sub) b.append(h('small', '', o.sub));
    } else b.textContent = o.t;
    return b;
  });
  const draw = (): void => markGroup(buttons, buttons.find((b) => b.dataset['v'] === c.value) ?? null);
  radioGroup(wrap, buttons, (b) => {
    if (c.value !== b.dataset['v']) {
      c.value = b.dataset['v'] ?? '';
      fire(c);
    }
    draw();
  });
  wrap.append(...buttons);
  c.addEventListener('change', draw);
  c.addEventListener('input', draw);
  // options added later by the page (e.g. the currency list)
  if (c instanceof HTMLSelectElement) new MutationObserver(() => {
    const now = Array.from(c.options).map((o) => o.value).join('|');
    if (now !== buttons.map((b) => b.dataset['v']).join('|') && wrap.isConnected) {
      const np = pickerFor(c, look);
      np.className = wrap.className;
      wrap.replaceWith(np);
    }
  }).observe(c, { childList: true });
  draw();
  return wrap;
}

export class Flow {
  readonly root: HTMLElement;
  readonly S: FlowStrings;
  mode: Mode = 'simple';
  state: 'steps' | 'done' = 'steps';
  cur = 0;
  steps: HTMLElement[] = [];
  private stage: HTMLElement;
  private go: HTMLButtonElement | null;
  private doneEls: HTMLElement[];
  private partyEls: HTMLElement[];
  private choices = new Map<string, { group: HTMLElement; buttons: HTMLButtonElement[]; explicit: string | null }>();
  private ui = {} as { bar: HTMLElement; fillEl: HTMLElement; count: HTMLElement; say: HTMLElement; doge: HTMLElement; live: HTMLElement; back: HTMLButtonElement; next: HTMLButtonElement; hint: HTMLElement; modeBtns: HTMLButtonElement[]; modebar: HTMLElement };
  private pendingGo = 0;
  private advTimer = 0;
  private wasValid = false;
  private lastSaid = '';
  private sched = 0;
  private key: string;
  private partied = new WeakSet<Element>();

  constructor(root: HTMLElement) {
    this.root = root;
    this.S = strings(root);
    const byId = (id: string): HTMLElement | null => document.getElementById(id);
    const ids = (a: string): HTMLElement[] => (root.getAttribute(a) ?? '').split(/\s+/).filter(Boolean).map(byId).filter((e): e is HTMLElement => !!e);
    this.inline();
    this.stage = root.querySelector<HTMLElement>('[data-fx-stage]') ?? root.querySelector<HTMLElement>('.fx-card') ?? root;
    this.stage.classList.add('fx-g-stage');
    this.go = (byId(root.getAttribute('data-fx-go') ?? '') as HTMLButtonElement | null) ?? null;
    this.doneEls = ids('data-fx-done');
    this.partyEls = ids('data-fx-party');
    for (const d of this.doneEls) d.classList.add('fx-g-result');
    this.key = 'dogejs.forms.step.' + (root.getAttribute('data-fx-flow') || location.pathname);
    this.pickers();
    this.steps = Array.from(root.querySelectorAll<HTMLElement>('[data-fx-step]'));
    this.steps.forEach((s, i) => {
      s.classList.add('fx-g-step');
      s.dataset['fxIdx'] = String(i);
    });
    this.build();
    this.wire();
    const bypass = this.bypassed();
    this.mode = bypass ? 'advanced' : readMode(storage('local'));
    const saved = Number(storage('session')?.getItem(this.key) ?? '0');
    this.cur = startAt(Number.isFinite(saved) ? saved : 0, this.active(), (i) => this.valid(i));
    if (this.cur < 0) this.cur = 0;
    // opened straight on a finished result (e.g. from a link that makes it at once): show the finish
    if (this.doneEls.some(visible) && this.go) this.state = 'done';
    this.apply(false);
  }

  /* ---------- setup ---------- */
  private inline(): void {
    for (const id of (this.root.getAttribute('data-fx-inline') ?? '').split(/\s+/).filter(Boolean)) {
      const dlg = document.getElementById(id) as HTMLDialogElement | null;
      const spot = this.root.querySelector<HTMLElement>(`[data-fx-more="${qv(id)}"]`);
      if (!dlg || !spot) continue;
      const body = dlg.querySelector('.m-body') ?? dlg;
      const box = spot.querySelector<HTMLElement>('.fx-more-in') ?? spot;
      box.append(...Array.from(body.childNodes));
      for (const g of Array.from(document.querySelectorAll<HTMLElement>(`[data-fx-badge-for="${qv(id)}"]`))) g.classList.add('fx-g-gearoff');
      // anything that still opens the dialog now brings the person to these settings in Advanced
      dlg.showModal = (): void => {
        this.setMode('advanced', true);
        spot.scrollIntoView?.({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
        spot.querySelector<HTMLElement>('input:not([type=hidden]),select,textarea,button')?.focus({ preventScroll: true });
      };
      dlg.show = dlg.showModal;
    }
  }

  private pickers(): void {
    for (const c of Array.from(this.root.querySelectorAll<HTMLSelectElement | HTMLInputElement>('select[data-fx-chips], select[data-fx-cards], input[type=range][data-fx-chips]'))) {
      const look = c.hasAttribute('data-fx-cards') ? 'cards' : 'chips';
      const p = pickerFor(c, look);
      p.classList.add(look === 'chips' ? 'fx-simple-only' : 'fx-g-cards');
      c.classList.add(look === 'chips' ? 'fx-g-chipsel' : 'fx-g-cardsel');
      const host = c.closest('.fx-control') ?? c;
      host.after(p);
    }
    for (const g of Array.from(this.root.querySelectorAll<HTMLElement>('[data-fx-choice]'))) {
      const buttons = Array.from(g.querySelectorAll<HTMLButtonElement>('[data-fx-pick]'));
      const entry = { group: g, buttons, explicit: null as string | null };
      this.choices.set(g.getAttribute('data-fx-choice') ?? '', entry);
      radioGroup(g, buttons, (b) => {
        entry.explicit = b.getAttribute('data-fx-pick');
        for (const id of (b.getAttribute('data-fx-clear') ?? '').split(/\s+/).filter(Boolean)) {
          const c = document.getElementById(id) as Ctl | null;
          if (c && c.value) {
            c.value = '';
            fire(c);
          }
        }
        this.refresh();
        const step = g.closest<HTMLElement>('[data-fx-step]');
        const at = step ? this.steps.indexOf(step) : -1;
        if (this.effective() === 'simple' && this.state === 'steps' && at === this.cur) {
          // one gentle move on after a pick (arrow keys may pick several on the way)
          window.clearTimeout(this.advTimer);
          this.advTimer = window.setTimeout(() => {
            if (this.cur === at && this.state === 'steps') this.next();
          }, reduced() ? 0 : 260);
        }
      });
    }
  }

  private build(): void {
    const S = this.S;
    // the switch
    const spot = this.root.querySelector<HTMLElement>('[data-fx-modebar]') ?? this.root.insertBefore(h('div', 'fx-modebar'), this.root.firstChild);
    spot.classList.add('fx-modebar');
    const sw = h('div', 'fx-mode');
    sw.setAttribute('aria-label', S.modeLabel);
    const b1 = h('button', 'fx-mode-b', S.simple);
    b1.dataset['m'] = 'simple';
    b1.dataset['i'] = 'sparkle';
    const b2 = h('button', 'fx-mode-b', S.advanced);
    b2.dataset['m'] = 'advanced';
    b2.dataset['i'] = 'list';
    sw.append(h('span', 'fx-mode-thumb'), b1, b2);
    radioGroup(sw, [b1, b2], (b) => this.setMode(b.dataset['m'] === 'advanced' ? 'advanced' : 'simple', true));
    spot.replaceChildren(sw);
    // progress and Doge, at the top of the card
    const top = h('div', 'fx-g-ui fx-g-top');
    const bar = h('div', 'fx-g-bar');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', S.progress);
    bar.setAttribute('aria-valuemin', '0');
    const fillEl = h('i', '');
    bar.append(fillEl);
    const count = h('span', 'fx-g-count');
    count.setAttribute('aria-hidden', 'true');
    top.append(bar, count);
    const doge = h('div', 'fx-g-ui fx-g-doge');
    doge.setAttribute('aria-hidden', 'true');
    const src = this.root.getAttribute('data-fx-doge');
    if (src) {
      const img = h('img', '');
      img.src = src;
      img.alt = '';
      img.width = 72;
      img.height = 72;
      doge.append(img);
    }
    const say = h('p', 'fx-g-say');
    doge.append(say);
    const live = h('p', 'fx-g-ui ap-sr');
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'polite');
    // Back / Next at the bottom
    const nav = h('div', 'fx-g-ui fx-g-nav');
    const back = h('button', 'u-btn alt fx-g-back', S.back);
    back.type = 'button';
    const next = h('button', 'u-btn fx-go fx-g-next', S.next);
    next.type = 'button';
    nav.append(back, next);
    const hint = h('p', 'fx-g-ui fx-g-hint');
    hint.hidden = true;
    this.stage.prepend(top, doge, live);
    this.stage.append(nav, hint);
    back.addEventListener('click', () => this.back());
    next.addEventListener('click', () => this.next());
    // the end of the finish: change answers, or more settings
    const host = this.doneEls[0];
    if (host) {
      const end = h('div', 'fx-g-ui fx-g-end');
      const ch = h('button', 'ap-textbtn fx-ico', S.change);
      ch.type = 'button';
      ch.dataset['i'] = 'pen';
      ch.addEventListener('click', () => {
        // the page's own "Edit" first, where it has one (it may have put the form away)
        const edit = document.getElementById(this.root.getAttribute('data-fx-edit') ?? '');
        if (edit) (edit as HTMLElement).click();
        this.state = 'steps';
        const a = this.active();
        this.cur = a[a.length - 1] ?? 0;
        this.apply(true);
      });
      const more = h('span', 'fx-g-more', S.more + ' ');
      const adv = h('button', 'ap-textbtn', S.moreGo);
      adv.type = 'button';
      adv.addEventListener('click', () => this.setMode('advanced', true));
      more.append(adv);
      end.append(ch, more);
      host.append(end);
    }
    this.ui = { bar, fillEl, count, say, doge, live, back, next, hint, modeBtns: [b1, b2], modebar: spot };
  }

  private wire(): void {
    const later = (): void => this.refresh();
    this.root.addEventListener('input', later, true);
    this.root.addEventListener('change', later, true);
    this.root.addEventListener('click', later, true);
    this.root.addEventListener('focusout', later, true);
    this.stage.addEventListener(
      'keydown',
      (e) => {
        if (this.mode !== 'simple' || this.state !== 'steps' || e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
        const t = e.target as HTMLElement;
        const text = (t instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'file', 'range', 'color'].includes(t.type)) || (t instanceof HTMLTextAreaElement && t.getAttribute('data-fx-enter') !== 'newline');
        if (!text || !t.closest('[data-fx-step]')) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        // let the page see the last keystroke first
        window.setTimeout(() => this.next(), 0);
      },
      true,
    );
    // a page that fills the form itself (Edit / Use again from its saved list) says so: start again at question one
    document.addEventListener('fx:filled', () => this.restart());
    const watch = [...this.doneEls, ...this.partyEls];
    for (const d of watch) new MutationObserver(() => this.onShown()).observe(d, { attributes: true, attributeFilter: ['hidden'] });
    // anything else the page shows or hides (e.g. a section that appears once the address checks out)
    this.mo = new MutationObserver(later);
    this.watchRoot();
  }
  private mo: MutationObserver | null = null;
  private watchRoot(): void {
    this.mo?.observe(this.root, { attributes: true, attributeFilter: ['hidden', 'class', 'disabled'], subtree: true });
  }

  /* ---------- state ---------- */
  private choiceValue(key: string): string | null {
    const c = this.choices.get(key);
    if (!c) return null;
    const derive = c.group.getAttribute('data-fx-derive');
    if (derive) {
      const f = document.getElementById(derive) as Ctl | null;
      if (f && f.value.trim()) return c.buttons.find((b) => !b.hasAttribute('data-fx-clear'))?.getAttribute('data-fx-pick') ?? null;
    }
    return c.explicit;
  }
  private choiceMap(): Record<string, string | null> {
    const o: Record<string, string | null> = {};
    for (const k of this.choices.keys()) o[k] = this.choiceValue(k);
    return o;
  }
  active(): number[] {
    return activeSteps(this.steps.map((s) => s.getAttribute('data-fx-when')), this.choiceMap());
  }
  info(i: number): StepInfo {
    const s = this.steps[i] as HTMLElement;
    const optional = s.hasAttribute('data-fx-optional');
    const g = s.matches('[data-fx-choice]') ? s : s.querySelector('[data-fx-choice]');
    if (g) return { optional, fields: [], choice: this.choiceValue(g.getAttribute('data-fx-choice') ?? '') };
    const need = s.getAttribute('data-fx-need');
    const fields = (s.matches('.fx-field') ? [s] : Array.from(s.querySelectorAll('.fx-field')))
      .filter((f) => visible(f) && controlOf(f))
      .map((f) => ({ state: readField(f), optional: (f.hasAttribute('data-fx-optional') || !!f.querySelector('.fx-opt, .ap-opt')) && !s.hasAttribute('data-fx-required') }));
    const out: StepInfo = { optional, fields };
    if (need) out.need = !!this.root.querySelector(need) || !!document.querySelector(need);
    return out;
  }
  valid(i: number): boolean {
    return i >= 0 && i < this.steps.length && stepValid(this.info(i));
  }
  private bypassed(): boolean {
    const sel = this.root.getAttribute('data-fx-bypass');
    if (!sel) return false;
    const e = document.querySelector(sel);
    return !!e && visible(e);
  }
  private effective(): Mode {
    return this.bypassed() ? 'advanced' : this.mode;
  }

  setMode(m: Mode, user: boolean): void {
    if (user) writeMode(storage('local'), m);
    const was = this.mode;
    this.mode = m;
    if (m === 'simple' && was !== 'simple') {
      // come back to the first question that still needs an answer (or where the person was)
      this.state = this.doneEls.some(visible) && this.state === 'done' ? 'done' : 'steps';
      this.cur = startAt(this.cur, this.active(), (i) => this.valid(i));
      if (this.cur < 0) this.cur = 0;
    }
    this.apply(false);
    if (user) this.ui.modeBtns.find((b) => b.dataset['m'] === m)?.focus();
  }

  /* ---------- moving ---------- */
  next(): void {
    if (this.effective() !== 'simple' || this.state !== 'steps') return;
    if (!this.valid(this.cur)) {
      // show why, calmly
      for (const f of Array.from((this.steps[this.cur] as HTMLElement).querySelectorAll('.fx-field'))) if (readField(f) !== 'ok') f.classList.add('is-touched');
      this.refresh();
      return;
    }
    const a = this.active();
    const n = nextOf(this.cur, a);
    if (n >= 0) {
      this.cur = n;
      this.apply(true);
      return;
    }
    this.finish();
  }
  back(): void {
    if (this.state === 'done') {
      this.state = 'steps';
      this.apply(true);
      return;
    }
    const p = prevOf(this.cur, this.active());
    if (p >= 0) {
      this.cur = p;
      this.apply(true);
    }
  }
  private finish(): void {
    if (this.root.getAttribute('data-fx-done-on') === 'show') return;
    if (this.go) {
      if (this.go.disabled) {
        this.ui.hint.hidden = false;
        return;
      }
      this.pendingGo = Date.now();
      this.go.click();
      window.setTimeout(() => {
        if (this.doneEls.some(visible)) this.enterDone(true);
      }, 0);
      return;
    }
    this.enterDone(true);
  }
  private enterDone(party: boolean): void {
    if (this.state === 'done') party = false; // already there (the page and the button both said so)
    this.state = 'done';
    this.apply(false);
    const first = this.doneEls.find(visible);
    if (first) {
      first.scrollIntoView?.({ block: 'start', behavior: 'auto' });
      const focusable = first.querySelector<HTMLElement>('h2[tabindex], .fx-copy, input[readonly], button, a[href]');
      focusable?.focus({ preventScroll: true });
    }
    if (party && !this.partyEls.length) this.party();
  }
  private onShown(): void {
    for (const p of this.partyEls) {
      if (visible(p) && !this.partied.has(p)) {
        this.partied.add(p);
        this.party();
      } else if (!visible(p)) this.partied.delete(p);
    }
    const shown = this.doneEls.some(visible);
    if (shown && this.state === 'steps') {
      if (this.root.getAttribute('data-fx-done-on') === 'show') return this.enterDone(true);
      if (this.go && Date.now() - this.pendingGo < 1500) return this.enterDone(true);
      // the page filled the form itself (Edit / Use again): start again from the first question, answers kept
      if (this.go && this.effective() === 'simple') this.restart();
    } else if (!shown && this.state === 'done' && this.doneEls.length) {
      this.state = 'steps';
      this.cur = startAt(this.cur, this.active(), (i) => this.valid(i));
      this.apply(false);
    }
  }

  /** Back to question one with the answers the page has put in (choices follow the data). */
  restart(): void {
    for (const c of this.choices.values()) c.explicit = null;
    for (const [k, c] of this.choices) {
      const d = c.group.getAttribute('data-fx-derive');
      const f = d ? (document.getElementById(d) as Ctl | null) : null;
      if (f) c.explicit = f.value.trim() ? this.choiceValue(k) : (c.buttons.find((b) => b.hasAttribute('data-fx-clear'))?.getAttribute('data-fx-pick') ?? null);
    }
    this.state = 'steps';
    this.cur = this.active()[0] ?? 0;
    this.apply(false);
  }

  /* ---------- drawing ---------- */
  refresh(): void {
    if (this.sched) return;
    this.sched = window.setTimeout(() => {
      this.sched = 0;
      this.draw(false);
    }, 0);
  }
  private apply(user: boolean): void {
    this.draw(user);
  }
  private draw(user: boolean): void {
    // our own class changes must not wake the observer again
    this.mo?.disconnect();
    try {
      this.paint(user);
    } finally {
      this.mo?.takeRecords();
      this.watchRoot();
    }
  }
  private paint(user: boolean): void {
    const S = this.S;
    const mode = this.effective();
    const r = this.root;
    r.setAttribute('data-fx-mode', mode);
    r.setAttribute('data-fx-state', this.state);
    this.ui.modebar.hidden = this.bypassed();
    const mb = this.ui.modeBtns;
    markGroup(mb, mb.find((b) => b.dataset['m'] === this.mode) ?? null);
    for (const [k, c] of this.choices) {
      const v = this.choiceValue(k);
      markGroup(c.buttons, c.buttons.find((b) => b.getAttribute('data-fx-pick') === v) ?? null);
    }
    const a = this.active();
    if (!a.includes(this.cur)) this.cur = a.find((i) => i > this.cur) ?? a[a.length - 1] ?? 0;
    const pos = Math.max(0, a.indexOf(this.cur));
    const total = a.length;
    r.classList.toggle('fx-g-first', pos === 0 && this.state === 'steps');
    // which part of the card is on screen
    for (const e of Array.from(this.stage.querySelectorAll('.fx-g-off, .fx-g-path, .fx-g-cur'))) e.classList.remove('fx-g-off', 'fx-g-path', 'fx-g-cur');
    if (mode === 'simple') {
      if (this.state === 'steps') {
        const cur = this.steps[this.cur];
        if (cur) {
          cur.classList.add('fx-g-cur');
          this.showOnly([cur]);
        }
      } else {
        const inside = this.doneEls.filter((d) => this.stage.contains(d));
        if (inside.length) this.showOnly(inside);
      }
      r.classList.toggle('fx-g-stage-off', this.state === 'done' && !this.doneEls.some((d) => this.stage.contains(d)));
    } else r.classList.remove('fx-g-stage-off');
    // progress, Doge, buttons
    const info = this.steps[this.cur] ? this.info(this.cur) : { optional: true, fields: [] };
    const ok = stepValid(info);
    const done = this.state === 'done';
    const pct = progressPct(pos, total, ok, done);
    this.ui.fillEl.style.width = pct + '%';
    this.ui.bar.setAttribute('aria-valuemax', String(total));
    this.ui.bar.setAttribute('aria-valuenow', String(done ? total : pos + 1));
    this.ui.bar.setAttribute('aria-valuetext', done ? S.ready : fill(S.step, { n: pos + 1, total }));
    this.ui.bar.classList.toggle('is-full', done || (ok && pos === total - 1));
    this.ui.count.textContent = done ? S.ready : fill(S.count, { n: pos + 1, total });
    const step = this.steps[this.cur];
    const ask = step?.getAttribute('data-fx-ask') ?? '';
    const isField = info.choice === undefined && info.fields.length > 0 && !stepSkippable(info);
    const happy = ok && isField;
    if (happy && !this.wasValid && mode === 'simple') {
      const yays = (step?.getAttribute('data-fx-yay') || S.yays).split('|');
      this.ui.say.textContent = yays[(this.cur + pos) % yays.length] ?? '';
      this.ui.doge.classList.remove('is-happy');
      void this.ui.doge.offsetWidth;
      this.ui.doge.classList.add('is-happy');
    } else if (!happy || user) {
      this.ui.say.textContent = ask;
      this.ui.doge.classList.remove('is-happy');
    }
    if (user) this.ui.say.textContent = ask;
    if (done) {
      this.ui.say.textContent = S.readySay;
      this.ui.doge.classList.add('is-happy');
    }
    this.wasValid = happy && !done;
    const last = nextOf(this.cur, a) < 0;
    const goText = this.go?.textContent?.trim() || r.getAttribute('data-fx-finish') || S.finish;
    this.ui.next.textContent = stepSkippable(info) && !last ? S.skip : last ? goText : S.next;
    this.ui.next.disabled = !ok;
    this.ui.next.hidden = !!step?.hasAttribute('data-fx-nonext') || (last && r.getAttribute('data-fx-done-on') === 'show');
    this.ui.back.hidden = pos === 0;
    this.ui.next.classList.toggle('is-last', last);
    this.ui.hint.hidden = !(last && ok && this.go?.disabled && !step?.hasAttribute('data-fx-nonext'));
    if (!this.ui.hint.hidden && !this.ui.hint.childElementCount) {
      const b = h('button', 'ap-textbtn', S.moreGo);
      b.type = 'button';
      b.addEventListener('click', () => this.setMode('advanced', true));
      this.ui.hint.append(S.fixAdv + ' ', b);
    }
    try {
      storage('session')?.setItem(this.key, String(this.cur));
    } catch {
      /* fine */
    }
    if (user && mode === 'simple') {
      const said = done ? S.ready : `${fill(S.step, { n: pos + 1, total })}. ${ask}`;
      if (said !== this.lastSaid) {
        this.lastSaid = said;
        this.ui.live.textContent = said;
      }
      if (!done && step) {
        const top = this.stage.getBoundingClientRect().top;
        if (top < 0 || top > innerHeight * 0.6) this.stage.scrollIntoView?.({ block: 'start', behavior: 'auto' });
        const f = step.querySelector<HTMLElement>('[role=radio][tabindex="0"], input:not([type=hidden]):not([type=file]):not([type=range]):not(:disabled):not(.ap-offscreen), textarea:not(:disabled), select:not(.fx-g-chipsel):not(.fx-g-cardsel), [role=radio], button:not([hidden]):not(:disabled), a[href]');
        f?.focus({ preventScroll: true });
      }
    }
  }

  /** Simple mode: inside the card, only `nodes` (and the flow's own parts) stay on screen. */
  private showOnly(nodes: HTMLElement[]): void {
    const keep = new Set<Element>();
    for (const n of nodes) {
      let x: Element | null = n;
      while (x && x !== this.stage) {
        keep.add(x);
        x = x.parentElement;
      }
    }
    for (const n of keep) {
      if (!nodes.includes(n as HTMLElement)) n.classList.add('fx-g-path');
      const p = n.parentElement;
      if (!p) continue;
      for (const sib of Array.from(p.children)) {
        if (keep.has(sib) || sib.classList.contains('fx-g-ui') || sib.classList.contains('fx-g-keep') || sib.tagName === 'DIALOG' || sib.tagName === 'SCRIPT') continue;
        sib.classList.add('fx-g-off');
      }
    }
  }

  /** A short burst of coins and confetti (none with reduced motion). */
  party(): void {
    if (reduced() || typeof document === 'undefined') return;
    const cv = h('canvas', 'fx-party');
    cv.setAttribute('aria-hidden', 'true');
    const W = (cv.width = innerWidth);
    const H = (cv.height = innerHeight);
    const g = cv.getContext('2d');
    if (!g) return;
    document.body.append(cv);
    const cols = ['#FDC606', '#E8A800', '#1E9E5A', '#2F220C', '#FFE58A'];
    const ps = Array.from({ length: 90 }, (_, i) => ({
      x: W / 2 + (Math.random() - 0.5) * W * 0.3,
      y: H * 0.42,
      vx: (Math.random() - 0.5) * 14,
      vy: -8 - Math.random() * 10,
      r: 5 + Math.random() * 7,
      a: Math.random() * 6,
      va: (Math.random() - 0.5) * 0.3,
      coin: i % 3 === 0,
      c: cols[i % cols.length] as string,
    }));
    const t0 = performance.now();
    const frame = (t: number): void => {
      const k = (t - t0) / 1500;
      g.clearRect(0, 0, W, H);
      g.globalAlpha = Math.max(0, 1 - Math.max(0, k - 0.6) / 0.4);
      for (const p of ps) {
        p.vy += 0.42;
        p.x += p.vx;
        p.y += p.vy;
        p.a += p.va;
        g.save();
        g.translate(p.x, p.y);
        g.rotate(p.a);
        if (p.coin) {
          g.scale(Math.abs(Math.cos(p.a * 2)) * 0.8 + 0.2, 1);
          g.fillStyle = '#FDC606';
          g.beginPath();
          g.arc(0, 0, p.r + 3, 0, Math.PI * 2);
          g.fill();
          g.strokeStyle = '#B07A00';
          g.lineWidth = 2;
          g.stroke();
          g.fillStyle = '#8A5A00';
          g.font = `800 ${Math.round(p.r * 1.3)}px system-ui,sans-serif`;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText('Ð', 0, 1);
        } else {
          g.fillStyle = p.c;
          g.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2);
        }
        g.restore();
      }
      if (k < 1) requestAnimationFrame(frame);
      else cv.remove();
    };
    requestAnimationFrame(frame);
  }
}

const flows: Flow[] = [];
/** Sets up every [data-fx-flow] under `root` (once each). */
export function initFlows(root: ParentNode = document): Flow[] {
  for (const r of Array.from(root.querySelectorAll<HTMLElement>('[data-fx-flow]'))) {
    if (r.dataset['fxFlowReady']) continue;
    r.dataset['fxFlowReady'] = '1';
    flows.push(new Flow(r));
  }
  return flows;
}
