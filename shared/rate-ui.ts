import { clear, el } from './dom.js';
import { parseManualRate } from './rate.js';

export interface RateControls {
  /** Prefix for element ids, such as "sh-s" gives sh-s-refresh, sh-s-manual, sh-s-setrate, sh-s-rateline. */
  id: string;
  currency: string;
  /** What the rate is right now, already formatted, or "No live rate yet." */
  line: string;
  /** The rate set by hand, formatted for the field, or '' when there is none. */
  manualText: string;
  /** Asks the rate service. Resolves true when updated, false when it failed, null when asked too soon. */
  refresh(): Promise<boolean | null>;
  /** Called with priceE8, or null to go back to the live rate. The caller saves it and redraws these controls. */
  setManual(priceE8: string | null): void;
  /** A sentence about where live rates come from, shown last. */
  source?: string;
}

/** The same "rate" block in every app's settings: the current rate, Refresh rate, and Set a rate by hand. */
export function rateControls(o: RateControls): HTMLElement[] {
  const msg = el('span', { class: 'u-help', role: 'status', 'aria-live': 'polite' });
  const refresh = el('button', { type: 'button', class: 'u-btn alt sm', id: `${o.id}-refresh`, onclick: async () => {
    refresh.disabled = true;
    const ok = await o.refresh();
    refresh.disabled = false;
    msg.textContent = ok === null ? 'The rate is asked for at most once a minute.' : ok ? 'Updated.' : 'Could not reach the rate service.';
  } }, 'Refresh rate');
  const manual = el('input', { type: 'text', id: `${o.id}-manual`, inputmode: 'decimal', autocomplete: 'off', placeholder: '0.08', 'aria-label': `1 DOGE in ${o.currency}` });
  manual.value = o.manualText;
  const state = el('p', { class: 'u-help', role: 'status', 'aria-live': 'polite' });
  const apply = el('button', { type: 'button', class: 'u-btn alt sm', id: `${o.id}-setrate`, onclick: () => {
    const t = manual.value.trim();
    clear(state);
    if (t === '') return o.setManual(null);
    const p = parseManualRate(t);
    if (!p) {
      state.append(el('span', { class: 'u-bad' }, 'Enter a number such as 0.08.'));
      return;
    }
    o.setManual(p);
  } }, o.manualText ? 'Update rate' : 'Use this rate');
  manual.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') apply.click();
  });
  return [
    el('p', { class: 'u-help', id: `${o.id}-rateline` }, o.line),
    el('div', { class: 'u-row' }, refresh, msg),
    el('label', { for: `${o.id}-manual` }, `Set a rate by hand: 1 DOGE = ? ${o.currency}`),
    el('div', { class: 'u-row ap-nowrap' }, manual, apply),
    state,
    el('p', { class: 'u-help' }, 'A rate set by hand is used instead of the live one. Leave it empty and tap the button to go back to the live rate.' + (o.source ? ' ' + o.source : '')),
  ];
}
