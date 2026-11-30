import { describe, expect, it } from 'vitest';
import {
  Store, K_CACHE, K_CONFIG, K_LIST, parseAddressList, parseListJson, exportListJson, summarize, movementOf, totalOf, combinedActivity,
  bucketSeries, sumSeries, sparkPaths, pointsOf, detectDisagreement, csvField, toCsv, csvHeader, isoLocal, isoUtc, selectRecords,
  formatDoge, formatFiat, koinuToFiat, parsePriceE8, parseManualRate, validateServerUrl, validateExplorer, explorerLink, sanitizeConfig,
  readAddress, buildDemoHistory, DemoSource, DEMO_ITEMS, DEMO_TIP, describeError, MAX_ADDRESSES, serializeSummary, deserializeSummary,
  ago, shorten, confirmationsText, checkServer,
  type RawTx, type StorageLike, type ServerHandle, type ChainSource, type ExportSource,
} from '../src/index.js';

const A = 'nUCAGGgZEPN1QyknmQe1oAku817bQAFKFt';
const B = 'nXaZmFn2DmMMkbheApBhnFDyvU72pPNEjZ';
const MAIN = 'D5bdvz9Ma1E1UPHSjccCJXfLraKiFUwHbT';
const OTHER = 'ncBp5cK1nWZ5Z8vA1x6Rr9y3sQdWk3a1Tm';
const D = 100_000_000n;
const id = (n: number) => n.toString(16).padStart(64, '0');

function recv(n: number, koinu: bigint, time: number, height = 100 + n): RawTx {
  return { txid: id(n), outputs: [{ address: A, valueKoinu: koinu }], inputs: [{ prevout: { address: OTHER, valueKoinu: koinu + 1_000_000n } }], feeKoinu: 1_000_000n, status: { confirmed: true, blockHeight: height, blockTime: time } };
}
function sent(n: number, amount: bigint, fee: bigint, change: bigint, time: number, height = 100 + n): RawTx {
  return {
    txid: id(n), feeKoinu: fee, status: { confirmed: true, blockHeight: height, blockTime: time },
    inputs: [{ prevout: { address: A, valueKoinu: amount + fee + change } }],
    outputs: [{ address: OTHER, valueKoinu: amount }, ...(change > 0n ? [{ address: A, valueKoinu: change }] : [])],
  };
}

describe('integer money', () => {
  it('formats exactly, never rounded', () => {
    expect(formatDoge(123_456_789_012n)).toBe('1,234.56789012');
    expect(formatDoge(100_000_000n)).toBe('1.00');
    expect(formatDoge(150_000_000n)).toBe('1.50');
    expect(formatDoge(-5n)).toBe('-0.00000005');
    expect(formatDoge(0n)).toBe('0.00');
  });
  it('converts to fiat half up, symmetric for negatives', () => {
    const rate = parsePriceE8('0.08') as bigint;
    expect(koinuToFiat(100n * D, rate)).toBe(800n);
    expect(koinuToFiat(-100n * D, rate)).toBe(-800n);
    expect(koinuToFiat(1n, rate)).toBe(0n);
    expect(formatFiat(-123_456n, 'USD')).toBe('-$1,234.56');
    expect(parseManualRate('0,08')).toBe('8000000');
    expect(parseManualRate('abc')).toBeNull();
  });
});

describe('balance and history in koinu', () => {
  it('works out received, sent, fee and net change', () => {
    const r = movementOf(A, recv(1, 500n * D, 1000), 200);
    expect(r.direction).toBe('received');
    expect(r.deltaKoinu).toBe(500n * D);
    expect(r.feeKoinu).toBeUndefined();
    const s = movementOf(A, sent(2, 100n * D, 2_260_000n, 40n * D, 2000, 150), 200);
    expect(s.direction).toBe('sent');
    expect(s.deltaKoinu).toBe(-(100n * D + 2_260_000n));
    expect(s.amountKoinu).toBe(100n * D);
    expect(s.feeKoinu).toBe(2_260_000n);
    expect(s.confirmations).toBe(51);
  });
  it('flags a spend whose inputs are unknown as not exact', () => {
    const t: RawTx = { txid: id(3), outputs: [{ address: A, valueKoinu: D }], inputs: [{}], status: { confirmed: false } };
    expect(movementOf(A, t, undefined).exact).toBe(false);
    expect(movementOf(A, { ...t, inputs: undefined }, undefined).exact).toBe(false);
  });
  it('treats paying yourself as a self transfer costing only the fee', () => {
    const t: RawTx = { txid: id(4), feeKoinu: 3_000_000n, status: { confirmed: true, blockHeight: 10, blockTime: 5 }, inputs: [{ prevout: { address: A, valueKoinu: 10n * D } }], outputs: [{ address: A, valueKoinu: 10n * D - 3_000_000n }] };
    const m = movementOf(A, t, 10);
    expect(m.direction).toBe('self');
    expect(m.deltaKoinu).toBe(-3_000_000n);
    expect(m.amountKoinu).toBe(10n * D - 3_000_000n);
  });
  it('does not report a fee that another party paid', () => {
    const t: RawTx = { txid: id(5), feeKoinu: 3_000_000n, status: { confirmed: true, blockHeight: 10, blockTime: 5 }, inputs: [{ prevout: { address: A, valueKoinu: 5n * D } }, { prevout: { address: OTHER, valueKoinu: 5n * D } }], outputs: [{ address: OTHER, valueKoinu: 10n * D - 3_000_000n }] };
    expect(movementOf(A, t, 10).feeKoinu).toBeUndefined();
  });
  it('sums balances and running balances oldest to newest, whatever the order given', () => {
    const txs = [sent(3, 100n * D, 1_000_000n, 0n, 3000), recv(2, 50n * D, 2000), recv(1, 300n * D, 1000)];
    const s = summarize(A, txs, { tipHeight: 120 });
    expect(s.confirmedKoinu).toBe(300n * D + 50n * D - 100n * D - 1_000_000n);
    expect(s.movements.map((m) => m.txid)).toEqual([id(3), id(2), id(1)]);
    expect(s.movements.map((m) => m.runningKoinu)).toEqual([s.confirmedKoinu, 350n * D, 300n * D]);
    expect(s.lastActivity).toBe(3_000_000);
    const shuffled = summarize(A, [txs[1] as RawTx, txs[2] as RawTx, txs[0] as RawTx], { tipHeight: 120 });
    expect(shuffled.movements.map((m) => m.runningKoinu)).toEqual(s.movements.map((m) => m.runningKoinu));
  });
  it('keeps pending apart from confirmed and counts it in the total', () => {
    const pend: RawTx = { txid: id(9), outputs: [{ address: A, valueKoinu: 7n * D }], inputs: [{ prevout: { address: OTHER, valueKoinu: 8n * D } }], status: { confirmed: false } };
    const s = summarize(A, [pend, recv(1, 10n * D, 1000)], { tipHeight: 105 });
    expect(s.confirmedKoinu).toBe(10n * D);
    expect(s.pendingKoinu).toBe(7n * D);
    expect(s.totalKoinu).toBe(17n * D);
    expect(s.movements[0]?.confirmed).toBe(false);
    expect(s.movements[0]?.confirmations).toBe(0);
    expect(s.movements[0]?.runningKoinu).toBe(17n * D);
  });
  it('ignores a transaction listed twice', () => {
    const s = summarize(A, [recv(1, D, 1000), recv(1, D, 1000)]);
    expect(s.confirmedKoinu).toBe(D);
    expect(s.txCount).toBe(1);
  });
  it('anchors a cut history to the known balance', () => {
    const txs = [recv(2, 5n * D, 2000), recv(1, 5n * D, 1000)];
    const s = summarize(A, txs, { limit: 2, anchorConfirmedKoinu: 100n * D });
    expect(s.complete).toBe(false);
    expect(s.anchored).toBe(true);
    expect(s.confirmedKoinu).toBe(100n * D);
    expect(s.movements[0]?.runningKoinu).toBe(100n * D);
    expect(s.movements[1]?.runningKoinu).toBe(95n * D);
    const noAnchor = summarize(A, txs, { limit: 2 });
    expect(noAnchor.complete).toBe(false);
    expect(noAnchor.anchored).toBe(false);
    expect(noAnchor.confirmedKoinu).toBe(10n * D);
  });
  it('totals several addresses and merges their activity', () => {
    const a = summarize(A, [recv(1, 4n * D, 1000)]);
    const b = summarize(B, [{ ...recv(2, 6n * D, 2000), outputs: [{ address: B, valueKoinu: 6n * D }] }]);
    expect(totalOf([a, b, undefined]).confirmedKoinu).toBe(10n * D);
    expect(combinedActivity([a, b]).map((m) => m.address)).toEqual([B, A]);
  });
  it('stays exact above 2^53 koinu', () => {
    const big = 9_007_199_254_740_993n; // 2^53 + 1
    const s = summarize(A, [recv(1, big, 1000), recv(2, 1n, 2000)]);
    expect(s.confirmedKoinu).toBe(big + 1n);
  });
});

describe('sparkline buckets', () => {
  const pts = [{ time: 100, balance: 10n }, { time: 250, balance: 30n }, { time: 900, balance: 5n }];
  it('gives the balance at the end of each bucket', () => {
    expect(bucketSeries(pts, 0, 1000, 5)).toEqual([10n, 30n, 30n, 30n, 5n]);
  });
  it('is 0 before the first activity and carries values forward', () => {
    expect(bucketSeries(pts, 0, 1000, 10)).toEqual([10n, 10n, 30n, 30n, 30n, 30n, 30n, 30n, 5n, 5n]);
    expect(bucketSeries([{ time: 700, balance: 9n }], 0, 1000, 4)).toEqual([0n, 0n, 9n, 9n]);
  });
  it('starts from the balance before the window', () => {
    expect(bucketSeries(pts, 500, 1000, 2)).toEqual([30n, 5n]);
  });
  it('handles empty and bad input', () => {
    expect(bucketSeries([], 0, 100, 3)).toEqual([0n, 0n, 0n]);
    expect(bucketSeries(pts, 10, 10, 3)).toEqual([]);
    expect(bucketSeries(pts, 0, 10, 0)).toEqual([]);
  });
  it('sums series and draws paths', () => {
    expect(sumSeries([[1n, 2n], [10n, 20n]])).toEqual([11n, 22n]);
    expect(sumSeries([])).toEqual([]);
    const p = sparkPaths([0n, 5n, 10n], 100, 20, 2);
    expect(p.line.startsWith('M2 18')).toBe(true);
    expect(p.line.endsWith('L98 2')).toBe(true);
    expect(sparkPaths([7n, 7n, 7n], 100, 20).line).toBe('M2 10 L50 10 L98 10');
    expect(sparkPaths([], 100, 20).line).toBe('');
  });
  it('takes points from a summary oldest first', () => {
    const s = summarize(A, [recv(2, D, 2000), recv(1, D, 1000)]);
    expect(pointsOf(s)).toEqual([{ time: 1_000_000, balance: D }, { time: 2_000_000, balance: 2n * D }]);
  });
});

describe('address list parsing', () => {
  it('reads one address per line with optional labels', () => {
    const r = parseAddressList(`${A} Savings\n\n# note\n${B},"Daily use"\n`);
    expect(r.lines).toHaveLength(2);
    expect(r.fresh.map((l) => [l.address, l.label])).toEqual([[A, 'Savings'], [B, 'Daily use']]);
    expect(r.network).toBe('testnet');
    expect(r.canAdd).toBe(true);
  });
  it('reports invalid, duplicate and known lines', () => {
    const r = parseAddressList(`${A}\n${A}\nnotanaddress\n${B}`, [{ address: B }], 'testnet');
    expect(r.lines.map((l) => l.status)).toEqual(['ok', 'duplicate', 'invalid', 'known']);
    expect(r.canAdd).toBe(false); // one invalid line blocks the whole paste
    expect(r.fresh).toHaveLength(1);
  });
  it('refuses mixed networks', () => {
    const r = parseAddressList(`${A}\n${MAIN}`);
    expect(r.mixed).toBe(true);
    expect(r.canAdd).toBe(false);
    expect(r.lines[1]?.status).toBe('wrong-network');
    const e = parseAddressList(MAIN, [{ address: A }], 'testnet');
    expect(e.mixed).toBe(true);
    expect(e.canAdd).toBe(false);
  });
  it('detects mainnet and clears nothing valid', () => {
    const r = parseAddressList(MAIN);
    expect(r.network).toBe('mainnet');
    expect(r.canAdd).toBe(true);
  });
  it('refuses secrets and keeps them out of the result', () => {
    const phrase = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
    const r = parseAddressList(`${A}\n${phrase}`);
    expect(r.hasSecret).toBe(true);
    expect(r.canAdd).toBe(false);
    expect(JSON.stringify(r)).not.toContain('abandon');
    const hex = parseAddressList('a'.repeat(64));
    expect(hex.hasSecret).toBe(true);
  });
  it('limits the list size', () => {
    const r = parseAddressList(A, new Array(MAX_ADDRESSES).fill(0).map((_, i) => ({ address: 'x' + i })), 'testnet');
    expect(r.tooMany).toBe(true);
    expect(r.canAdd).toBe(false);
  });
  it('round-trips a list file and refuses bad ones', () => {
    const json = exportListJson([{ address: A, label: 'Savings', addedAt: 1 }, { address: B, label: '', addedAt: 2 }], 'testnet', 0);
    const back = parseListJson(json);
    expect(back).toEqual({ ok: true, network: 'testnet', items: [{ address: A, label: 'Savings' }, { address: B, label: '' }] });
    expect(parseListJson('nope').ok).toBe(false);
    expect(parseListJson('{"format":"other"}').ok).toBe(false);
    const mixed = JSON.stringify({ format: 'dogejs-watch-list', version: 1, addresses: [{ address: A }, { address: MAIN }] });
    expect(parseListJson(mixed).ok).toBe(false);
    const dup = parseListJson(json, [{ address: A }, { address: B }], 'testnet');
    expect(dup.ok).toBe(false);
    const secret = JSON.stringify({ format: 'dogejs-watch-list', version: 1, addresses: [{ address: A, label: 'x' }, { address: '0x' + 'ab'.repeat(32) }] });
    expect(parseListJson(secret).ok).toBe(false);
  });
});

describe('servers disagreeing', () => {
  const ok = (server: string, c: bigint, tip: number) => ({ server, ok: true, confirmedKoinu: c, tipHeight: tip, pendingKoinu: 0n });
  it('is quiet when servers agree or only one answered', () => {
    expect(detectDisagreement([ok('a', 5n, 10), ok('b', 5n, 10)])).toBeNull();
    expect(detectDisagreement([ok('a', 5n, 10), { server: 'b', ok: false, error: 'down' }])).toBeNull();
    expect(detectDisagreement([])).toBeNull();
  });
  it('flags a different confirmed balance and notes a lagging tip', () => {
    const d = detectDisagreement([ok('a', 5n, 10), ok('b', 6n, 11)]);
    expect(d?.readings).toHaveLength(2);
    expect(d?.maybeBehind).toBe(true);
    expect(d?.tipSpread).toBe(1);
    expect(detectDisagreement([ok('a', 5n, 10), ok('b', 6n, 10)])?.maybeBehind).toBe(false);
  });
  it('ignores differences in pending amounts', () => {
    expect(detectDisagreement([{ ...ok('a', 5n, 10), pendingKoinu: 1n }, { ...ok('b', 5n, 10), pendingKoinu: 2n }])).toBeNull();
  });
  it('is found through readAddress with fake servers', async () => {
    const mk = (url: string, txs: RawTx[], tip: number, net = 'testnet'): ServerHandle => ({
      url, network: 'testnet',
      source: { name: url, getTipHeight: async () => tip, getNetwork: async () => net, getAddressTransactions: async () => txs },
    });
    const full = [recv(2, 5n * D, 2000), recv(1, 5n * D, 1000)];
    const r = await readAddress([mk('https://a', full, 10), mk('https://b', full.slice(1), 9)], A);
    expect(r.usedServer).toBe('https://a');
    expect(r.summary?.confirmedKoinu).toBe(10n * D);
    expect(r.disagreement?.readings.map((x) => x.confirmedKoinu)).toEqual([10n * D, 5n * D]);
    const same = await readAddress([mk('https://a', full, 10), mk('https://b', full, 10)], A);
    expect(same.disagreement).toBeNull();
  });
  it('falls back to a second server and reports failures by kind', async () => {
    const down: ChainSource = { name: 'down', getTipHeight: async () => { throw Object.assign(new Error('x'), { code: 'TIMEOUT' }); }, getNetwork: async () => 'testnet', getAddressTransactions: async () => [] };
    const up: ChainSource = { name: 'up', getTipHeight: async () => 5, getNetwork: async () => 'testnet', getAddressTransactions: async () => [recv(1, D, 1000)] };
    const h = (s: ChainSource, url: string): ServerHandle => ({ url, network: 'testnet', source: s });
    const r = await readAddress([h(down, 'https://d'), h(up, 'https://u')], A);
    expect(r.usedServer).toBe('https://u');
    expect(r.error).toBeUndefined();
    expect(r.readings[0]?.ok).toBe(false);
    const none = await readAddress([h(down, 'https://d')], A);
    expect(none.error?.kind).toBe('timeout');
    expect((await readAddress([], A)).error?.kind).toBe('no-server');
    const wrong = await readAddress([{ url: 'https://m', network: 'testnet', source: { ...up, getNetwork: async () => 'mainnet' } }], A);
    expect(wrong.error?.kind).toBe('wrong-network');
    expect(describeError(new Error('boom')).kind).toBe('unreachable');
  });
});

describe('CSV export', () => {
  const src: ExportSource[] = (() => {
    const s = summarize(A, [sent(3, 100n * D, 2_260_000n, 0n, 1_700_003_600), recv(2, 50n * D, 1_700_000_000), recv(1, 300n * D, 1_690_000_000)], { tipHeight: 500 });
    return [{ address: A, label: 'Savings, "main"', network: 'testnet', movements: s.movements }];
  })();
  const base = { now: 1_800_000_000_000, tzOffsetMin: 60 };
  it('escapes fields and neutralises formulas', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('two\nlines')).toBe('"two\nlines"');
    expect(csvField('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvField('@cmd')).toBe("'@cmd");
    expect(csvField(' padded ')).toBe('" padded "');
  });
  it('writes the columns, oldest first, with exact numbers', () => {
    const csv = toCsv(src, base);
    expect(csv.startsWith('﻿')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines.pop()).toBe('');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe(csvHeader().join(','));
    expect(lines[0]?.split(',')).toHaveLength(12);
    const first = lines[1] as string;
    expect(first).toContain('2023-07-22T04:26:40Z');
    expect(first).toContain('"Savings, ""main"""');
    expect(first).toContain(',Received,300,,300,300,400,');
    const last = lines[3] as string;
    expect(last).toContain(',Sent,100,0.0226,-100.0226,249.9774,');
    expect(last.endsWith(id(3))).toBe(true);
  });
  it('adds value columns labelled as export-time rate only when there is a rate', () => {
    const rate = { currency: 'USD' as const, priceE8: 8_000_000n, source: 'set by hand' };
    const csv = toCsv(src, { ...base, rate });
    const head = (csv.slice(1).split('\r\n')[0] as string).split(',');
    expect(head).toHaveLength(15);
    expect(head[12]).toBe('Value of amount (USD at export-time rate)');
    const row = (csv.slice(1).split('\r\n')[1] as string).split(',');
    expect(row[13]).toBe('24.00'); // the label holds one comma, so the columns shift by one here
    expect(row[14]).toBe('0.08');
    expect(csvHeader()).not.toContain('Rate source');
  });
  it('writes local time with its offset and filters by range', () => {
    expect(isoLocal(1_700_000_000_000, 60)).toBe('2023-11-14 23:13:20 +01:00');
    expect(isoLocal(1_700_000_000_000, -330)).toBe('2023-11-14 16:43:20 -05:30');
    expect(isoUtc(1_700_000_000_000)).toBe('2023-11-14T22:13:20Z');
    const r = selectRecords(src, { from: 1_699_000_000_000, to: 1_701_000_000_000, now: base.now });
    expect(r.map((x) => x.m.txid)).toEqual([id(2), id(3)]);
  });
  it('includes pending only when the range reaches now', () => {
    const pend: ExportSource = { address: B, label: '', network: 'testnet', movements: summarize(B, [{ txid: id(8), outputs: [{ address: B, valueKoinu: D }], status: { confirmed: false } }]).movements };
    expect(selectRecords([pend], { to: 1000, now: 5000 })).toHaveLength(0);
    expect(selectRecords([pend], { now: 5000 })).toHaveLength(1);
    expect(selectRecords([pend], { to: 9000, now: 5000 })).toHaveLength(1);
    const line = (toCsv([pend], base).slice(1).split('\r\n')[1] as string).split(',');
    expect(line[0]).toBe('');
    expect(line[10]).toBe('0');
  });
});

describe('explorer and server settings', () => {
  it('builds links from a site address or a template', () => {
    const tx = id(7);
    expect(explorerLink('https://dogechain.com/', 'tx', tx)).toBe(`https://dogechain.com/tx/${tx}`);
    expect(explorerLink('https://dogechain.com', 'address', MAIN)).toBe(`https://dogechain.com/address/${MAIN}`);
    expect(explorerLink('https://x.example/t/{txid}?a=1', 'tx', tx)).toBe(`https://x.example/t/${tx}?a=1`);
    expect(explorerLink('https://x.example/t/{txid}', 'address', MAIN)).toBeNull();
    expect(explorerLink('http://insecure.example/', 'tx', tx)).toBeNull();
    expect(explorerLink('javascript:alert(1)', 'tx', tx)).toBeNull();
    expect(explorerLink('https://x.example/', 'tx', '../../evil')).toBeNull();
    expect(validateExplorer('https://x.example/{other}').ok).toBe(false);
  });
  it('validates server urls', () => {
    expect(validateServerUrl('https://a.example/').ok).toBe(true);
    expect(validateServerUrl('http://a.example').ok).toBe(false);
    expect(validateServerUrl('http://localhost:3000').ok).toBe(true);
    expect(validateServerUrl('https://u:p@a.example').ok).toBe(false);
  });
  it('repairs a damaged config field by field', () => {
    const c = sanitizeConfig({ servers: [{ url: 'https://a.example/', network: 'testnet' }, { url: 'ftp://x', network: 'testnet' }, { url: 'https://a.example', network: 'testnet' }], currency: 'XYZ', intervalSec: 7, theme: 'dark', explorer: 'nonsense', manualRates: { USD: '8000000', EUR: '-1' } });
    expect(c.servers).toEqual([{ url: 'https://a.example', network: 'testnet' }]);
    expect(c.currency).toBe('DOGE');
    expect(c.intervalSec).toBe(120);
    expect(c.theme).toBe('dark');
    expect(c.explorer).toBe('https://dogechain.com/');
    expect(c.manualRates).toEqual({ USD: '8000000' });
    expect(sanitizeConfig(null).servers).toEqual([]);
  });
});

function memStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

describe('storage and its failures', () => {
  it('saves and loads the list, config and a cached summary', () => {
    const st = memStorage();
    const s = new Store(st);
    expect(s.saveList([{ address: A, label: 'Savings', addedAt: 5 }, { address: B, label: '', addedAt: 6 }])).toBe(true);
    expect(s.loadList().map((i) => i.address)).toEqual([A, B]);
    const summary = summarize(A, [recv(2, 5n * D, 2000), recv(1, 5n * D, 1000)], { tipHeight: 120 });
    s.saveCache(new Map([[A, { summary, savedAt: 99 }]]));
    const back = s.loadCache([A, B]);
    expect(back.get(A)?.savedAt).toBe(99);
    expect(back.get(A)?.summary.confirmedKoinu).toBe(10n * D);
    expect(back.get(A)?.summary.movements).toEqual(summary.movements);
    expect(back.has(B)).toBe(false);
    const c = { ...s.loadConfig(), currency: 'USD' as const };
    s.saveConfig(c);
    expect(new Store(st).loadConfig().currency).toBe('USD');
  });
  it('rejects damaged stored data without throwing', () => {
    const st = memStorage();
    st.data.set(K_LIST, 'not json');
    st.data.set(K_CONFIG, '[1,2');
    st.data.set(K_CACHE, JSON.stringify({ [A]: { savedAt: 1, s: { address: A, confirmed: '1.5', pending: '0', moves: [] } } }));
    const s = new Store(st);
    expect(s.loadList()).toEqual([]);
    expect(s.loadConfig().currency).toBe('DOGE');
    expect(s.loadCache([A]).size).toBe(0);
    st.data.set(K_LIST, JSON.stringify([{ address: A }, { address: 'bad' }, { address: A }, { address: MAIN }]));
    expect(s.loadList().map((i) => i.address)).toEqual([A]);
    expect(deserializeSummary(serializeSummary(summarize(A, [recv(1, D, 1)])), B)).toBeNull();
  });
  it('keeps working from memory when storage is missing', () => {
    const s = new Store(null);
    expect(s.ok).toBe(false);
    expect(s.saveList([{ address: A, label: '', addedAt: 1 }])).toBe(false);
    expect(s.loadList().map((i) => i.address)).toEqual([A]);
    expect(s.eraseAll()).toBe(true);
    expect(s.loadList()).toEqual([]);
  });
  it('survives a full or blocked storage', () => {
    const bad: StorageLike = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('blocked'); } };
    const s = new Store(bad);
    expect(s.loadList()).toEqual([]);
    expect(s.ok).toBe(false);
    expect(s.saveList([{ address: A, label: '', addedAt: 1 }])).toBe(false);
    expect(s.loadList().map((i) => i.address)).toEqual([A]); // from memory
    expect(s.eraseAll()).toBe(false);
  });
  it('erases everything it stored', () => {
    const st = memStorage();
    const s = new Store(st);
    s.saveList([{ address: A, label: '', addedAt: 1 }]);
    s.saveConfig(s.loadConfig());
    s.saveCache(new Map());
    s.saveRates({});
    expect([...st.data.keys()].filter((k) => k.startsWith('dogejs.watch.')).length).toBe(4);
    expect(s.eraseAll()).toBe(true);
    expect(st.data.size).toBe(0);
    expect(s.loadList()).toEqual([]);
  });
});

describe('demo data', () => {
  const now = 1_800_000_000_000;
  it('is deterministic, consistent and never negative', () => {
    for (const it of DEMO_ITEMS) {
      const h = buildDemoHistory(it.address, now);
      expect(buildDemoHistory(it.address, now).map((t) => t.txid)).toEqual(h.map((t) => t.txid));
      const s = summarize(it.address, h, { tipHeight: DEMO_TIP });
      expect(s.confirmedKoinu > 0n).toBe(true);
      expect(s.movements.every((m) => m.exact)).toBe(true);
      expect(s.movements.every((m) => m.runningKoinu >= 0n)).toBe(true);
      for (const t of h) {
        const out = t.outputs.reduce((a, o) => a + o.valueKoinu, 0n);
        const inn = (t.inputs ?? []).reduce((a, i) => a + (i.prevout?.valueKoinu ?? 0n), 0n);
        expect(inn - out).toBe(t.feeKoinu);
      }
    }
  });
  it('has a pending transaction and two simulated servers that disagree once', async () => {
    const a = new DemoSource(now, 'Simulated server A');
    const b = new DemoSource(now, 'Simulated server B', DEMO_ITEMS[2].address);
    const hs = [a, b].map((s, i): ServerHandle => ({ url: 'demo://' + i, network: 'testnet', source: s }));
    const tip = await readAddress(hs, DEMO_ITEMS[2].address);
    expect(tip.summary?.pendingKoinu).toBeGreaterThan(0n);
    expect(tip.disagreement?.maybeBehind).toBe(true);
    const other = await readAddress(hs, DEMO_ITEMS[0].address);
    expect(other.disagreement).toBeNull();
  });
});

describe('display helpers and server check', () => {
  it('words relative times and confirmations', () => {
    expect(ago(1000, 1000)).toBe('just now');
    expect(ago(0, 5 * 60_000)).toBe('5 min ago');
    expect(ago(0, 3 * 3_600_000)).toBe('3 h ago');
    expect(ago(0, 86_400_000)).toBe('1 day ago');
    expect(ago(0, 100 * 86_400_000)).toBe('1970-01-01');
    expect(shorten('abcdefghijklmnopqrstuvwxyz', 4, 3)).toBe('abcd…xyz');
    expect(confirmationsText(0)).toBe('Pending');
    expect(confirmationsText(1)).toBe('1 confirmation');
    expect(confirmationsText(250)).toBe('100+ confirmations');
  });
  it('checks which network a server serves', async () => {
    const src = (net: string, fail?: string): ChainSource => ({ name: 's', getNetwork: async () => { if (fail) throw Object.assign(new Error('x'), { code: fail }); return net; }, getTipHeight: async () => 1, getAddressTransactions: async () => [] });
    expect(await checkServer(src('mainnet'))).toEqual({ ok: true, network: 'mainnet' });
    expect(await checkServer(src('regtest'))).toEqual({ ok: true, network: 'testnet' });
    expect((await checkServer(src('unknown'))).ok).toBe(false);
    expect(await checkServer(src('', 'TIMEOUT'))).toEqual({ ok: false, reason: 'No answer from this server.' });
    expect((await checkServer(src('', 'NETWORK'))).ok).toBe(false);
    expect((await checkServer({ ...src('mainnet'), getNetwork: undefined })).ok).toBe(false);
  });
});

import { firstAddressStep } from '../src/addresses.js';
describe('first-run field', () => {
  const ok = DEMO_ITEMS[0].address;
  it('adds a complete valid address at once', () => {
    const r = firstAddressStep(ok);
    expect(r.kind).toBe('add');
    if (r.kind === 'add') expect(r.items[0]?.address).toBe(ok);
  });
  it('stays quiet while typing and on empty input', () => {
    expect(firstAddressStep('  ').kind).toBe('empty');
    const r = firstAddressStep('D5bd');
    expect(r.kind).toBe('hint');
    if (r.kind === 'hint') expect(r.bad).toBe(false);
  });
  it('speaks up about a long invalid address', () => {
    const r = firstAddressStep('D' + 'x'.repeat(40));
    expect(r.kind).toBe('hint');
    if (r.kind === 'hint') expect(r.bad).toBe(true);
  });
  it('refuses a recovery phrase', () => {
    expect(firstAddressStep('abandon ability able about above absent absorb abstract absurd abuse access accident').kind).toBe('secret');
  });
});

describe('activity days', () => {
  const now = new Date(2026, 10, 29, 15, 0).getTime();
  const at = (d: number, h = 9): number => new Date(2026, 10, d, h, 0).getTime();
  it('labels today, yesterday, a weekday, then the date', async () => {
    const { dayLabel, dayKey } = await import('../src/format.js');
    expect(dayLabel(at(29, 1), now, 'en-US')).toBe('Today');
    expect(dayLabel(at(28, 23), now, 'en-US')).toBe('Yesterday');
    expect(dayLabel(at(25), now, 'en-US')).toBe('Wednesday');
    expect(dayLabel(at(10), now, 'en-US')).toBe('Nov 10');
    expect(dayLabel(new Date(2025, 11, 31).getTime(), now, 'en-US')).toBe('Dec 31, 2025');
    expect(dayKey(at(3))).toBe('2026-11-03');
  });
  it('a time just after midnight and one just before are different days', async () => {
    const { dayKey } = await import('../src/format.js');
    expect(dayKey(new Date(2026, 10, 29, 0, 1).getTime())).not.toBe(dayKey(new Date(2026, 10, 28, 23, 59).getTime()));
  });
});
