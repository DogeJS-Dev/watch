import { clear, el } from './dom.js';
import { netLabel, type CommunityServer } from './servers.js';

export type RowResult = { ok: true } | { ok: false; reason: string };

/**
 * "Check community servers": one row per server with its address, a live "Checking…" line that turns into
 * "Answers" (green) or the reason (red), and a "Use this server" button once it answers. Same on every page.
 */
export function renderCommunityRows(host: HTMLElement, servers: readonly CommunityServer[], check: (s: CommunityServer) => Promise<RowResult>, use: (s: CommunityServer) => void): void {
  clear(host);
  if (servers.length === 0) {
    host.append(el('p', { class: 'u-help' }, 'No community server is listed for this network. Add your own above.'));
    return;
  }
  for (const c of servers) {
    const state = el('span', { class: 'u-help', role: 'status' }, 'Checking…');
    const useBtn = el('button', { type: 'button', class: 'u-btn alt sm', hidden: true, onclick: () => use(c) }, 'Use this server');
    host.append(el('div', { class: 'u-set' }, el('div', {}, el('b', {}, `${c.operator} community server (${netLabel(c.network)})`), el('small', { class: 'ap-url' }, c.url), el('br'), state), useBtn));
    void check(c).then((r) => {
      clear(state);
      if (r.ok) {
        state.append(el('span', { class: 'u-ok' }, 'Answers'));
        useBtn.hidden = false;
      } else state.append(el('span', { class: 'u-bad' }, r.reason));
    });
  }
}

/**
 * The "Free public service (BlockCypher)" row shown above the community servers, main network only.
 * It is checked (network and latest block) only when `probe` is true, that is, once the person has
 * entered an address: the page never contacts the service before that. `inUse` shows "In use" with a
 * one-tap "Stop using it"; otherwise "Use this". `budget()` is the quiet "N of 100 requests left this hour" line.
 */
export function publicServiceRow(o: {
  id: string;
  inUse: boolean;
  probe: boolean;
  check: () => Promise<RowResult>;
  use: () => void;
  stop: () => void;
  budget: () => string;
}): HTMLElement {
  const state = el('span', { class: 'u-help', role: 'status', id: `${o.id}-state` });
  const budget = el('small', { class: 'u-help', id: `${o.id}-budget` }, o.budget());
  const useBtn = el('button', { type: 'button', class: 'u-btn alt sm', id: `${o.id}-use`, hidden: o.inUse, onclick: () => o.use() }, 'Use this');
  const stopBtn = el('button', { type: 'button', class: 'u-btn alt sm', id: `${o.id}-stop`, hidden: !o.inUse, onclick: () => o.stop() }, 'Stop using it');
  const row = el(
    'div',
    { class: 'u-set', id: o.id },
    el('div', {}, el('b', {}, 'Free public service (BlockCypher)'), el('small', {}, 'Main network only. No account or key. Limited to about 100 requests an hour from your connection.'), el('small', {}, 'The service sees the addresses you look up.'), budget, el('br'), state),
    el('div', {}, useBtn, stopBtn),
  );
  if (o.inUse) state.append(el('span', { class: 'u-ok' }, 'In use'));
  else if (!o.probe) state.append('Checked when you use it.');
  else {
    state.append('Checking…');
    void o.check().then((r) => {
      clear(state);
      clear(budget);
      budget.append(o.budget());
      if (r.ok) state.append(el('span', { class: 'u-ok' }, 'Answers'));
      else state.append(el('span', { class: 'u-bad' }, r.reason));
    });
  }
  return row;
}

/** The one-line notice for pages that use the free service by default, with a one-tap switch. */
export function publicServiceNotice(id: string, switchLabel: string, onSwitch: () => void, extra = ''): HTMLElement {
  return el(
    'p',
    { class: 'u-help', id },
    `Using the free public service (BlockCypher). The service sees the addresses you look up.${extra ? ' ' + extra : ''} `,
    el('button', { type: 'button', class: 'u-btn alt sm', id: `${id}-switch`, onclick: () => onSwitch() }, switchLabel),
  );
}
