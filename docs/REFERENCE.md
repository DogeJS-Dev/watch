# @dogejs/watch

> The full reference. The short overview, screenshots and status are in the [README](../README.md).

A watch-only Dogecoin portfolio page. Paste addresses, see balances, history and one combined activity feed, and export a CSV for your records. It never asks for a key: private keys and recovery phrases are refused, and the list stays in the visitor's browser. The live page is at <https://dogejs.com/watch/>.

This package holds the source of that page and the helper library behind it (address list parsing, transaction history, balances, series for the charts, CSV export, server checks).

## Install

Not published to npm yet. Build it from this repository:

```sh
npm install
npm run build
```

When it is published: `npm install @dogejs/watch`. The page itself is `dist/watch.js`, a self-contained script that you serve from your own static host together with the page's HTML and CSS (the DogeJS site holds a copy).

## Quick example

```js
import { generatePrivateKey, getPublicKey, p2pkhAddress, testnet } from '@dogejs/core';
import { parseAddressList } from '@dogejs/watch';

const mine = p2pkhAddress(getPublicKey(generatePrivateKey()), testnet);
const result = parseAddressList(`# my addresses\n${mine} Savings\nnot-an-address`);
console.log(result.lines.map((l) => `${l.status}${l.label ? ' (' + l.label + ')' : ''}`)); // [ 'ok (Savings)', 'invalid' ]
```

Money is always integer koinu (`bigint`); there is no floating-point money.

## API overview

Named exports of `@dogejs/watch` (no DOM is touched on import):

- `addresses`: `parseAddressList` (one address per line with an optional label; mixed networks and secrets are flagged, not read), label cleaning.
- `txs`, `series`, `compare`: turning an address history into transactions, running balances, chart series, and comparing what several servers report.
- `fresh`: `findNew`, `markSeen`, `refreshPlan`, `planText` (which received payments are new since the visitor last looked; how often Watch may refresh within the free allowance).
- `csv`: `toCsv` and its helpers, with the export range and an optional fiat rate column.
- `servers`, `sync`, `store`, `config`, `rate`, `money`, `format`, `secrets`, `qr`, `demo`: server checks and sync, browser storage, settings, rates, formatting, the secret guard, QR drawing and the demo data.

`dist/watch.js` is the page itself (an IIFE), not an API.

## Status

Version 0.4.0 (new payments are marked New, with an optional sound or notification; Advanced shows the refresh arithmetic within the free allowance), not published to npm. Not audited. Tested with unit tests and in a headless browser against fake servers. It has not been run against a real Esplora or electrs-doge server (the community servers were unreachable during development), and nothing has been run against the real Dogecoin network. Balances are computed from the history a server reports and a server can report wrong data; with several servers the page flags disagreement. The page can fetch a fiat exchange rate from CoinGecko, uses the free public service (BlockCypher, built from its captured responses) for main network addresses unless you turn it off, and offers a short list of community servers; all are visible in its settings.

## Licence

MIT, see [LICENSE](../LICENSE). DogeJS is an independent community project and is not affiliated with the Dogecoin Foundation.
