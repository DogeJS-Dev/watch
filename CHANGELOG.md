# Changelog

Nothing has been published to npm yet, so 0.1.0 is not a published release. The date is when the first version was built.

## 0.5.1 (2026-12-03)

### Changed
- The free public services are now a pool: Dogechain.com and SoChain are asked first, BlockCypher and Blockchair after. When one is at its limit or not answering, the next one answers, so the page keeps working. (backends 0.4.0)

## 0.5.0 (2026-12-01)

### Added
- Add from a link: opening `/watch/app/#add=<address>` (optionally `&name=<name>`, several addresses separated by commas, at most 10) shows a small card, "Add this address to your watch list?", with each address in full (first and last characters emphasised) and the buttons Add and Not now. Nothing is added, and no chain service is asked, before the tap; the `#add=` part is then removed from the address bar. Invalid and wrong-network addresses are refused with one line each, an address already in the list is named, names are plain text, and a link holding a private key or recovery phrase is refused and removed from the address bar at once. The DogeJS Vault links here after a paper vault is made. `parseAddLink`, `isAddLink`, `addressParts`, `addressFromScan` in `addlink.ts`.
- "Scan a QR code" on the first screen and in "Add addresses", where the browser has a barcode reader and a camera (Chrome and Edge on Android and macOS). Payment QR codes (`dogecoin:D...?amount=...`) and Watch links give their address; a QR code holding a secret is refused.

### Changed
- "Add addresses": an address already in your list (or given twice) is said calmly, no longer shown as an error.
- The privacy line under the list: "Watch only reads public data. The service it asks learns which addresses you look up."

### Tests
- 70 -> 87 unit tests (`test/addlink.test.ts`), and a browser test `e2e/addlink.py` (Chrome, 390 touch and 1360: card, no request before the tap, fragment never reaches the server, Add, Not now, already listed, invalid, wrong network, hostile name, secret, 10-address cap, scan with a stand-in barcode reader and a fake camera).

### Storage
- Unchanged. A list added from a link is stored exactly like a pasted one.

## 0.4.0 (2026-12-01)

### Added
- New payments: a received payment that arrived since you last looked is marked New (and the total card says "+X DOGE in N payments since you last looked", with Mark as seen). An address added to the list never counts as new; neither does the history on the very first visit.
- Advanced, "New payments": Highlight only (default), Highlight and a short sound, or Sound and a notification. Notifications are asked for once, only when you pick that option; if the browser says no, sound is used. With notifications on, Watch keeps checking while the tab is in the background and puts the count in the tab title.
- Advanced shows the refresh arithmetic in one line, for example "3 addresses: about 4 requests per refresh, every 5 minutes (slowed down to fit) = about 48 an hour. The free service allows 100 an hour and 1,000 a day ...".

### Changed
- Advanced, Servers: with the free service in use and no server of your own, the list says "No server of your own. Main network addresses are read through the free service above." (it said "nothing new is read", which was not true).

### Storage
- New key `dogejs.watch.seen` (addresses already shown and received txids already seen, at most 3,000), erased with everything else. Settings gain an optional `alerts` field (default "off"); older settings load unchanged.

## 0.3.1 (2026-11-30)

### Changed
- The bar says "Could not update" (amber dot) instead of "Updated just now" when the last read failed for every address; the reason is said once, in the notice, not again on every card.
- An address without a name shows its short form once (no second copy on the right).
- First screen: as narrow as the other apps' forms, with the same gear "Advanced" button.
- The rate source reads "CoinGecko, 17:24" on screen (the exported CSV keeps the exact time).
- 4 tests (66 in all). Stored data and formats unchanged.

## 0.3.0 (2026-11-29)

### Added
- Recent activity is grouped by day ("Today", "Yesterday", a weekday, then the date) with the time on each row. Pending transactions sit under "Waiting for a block". `dayLabel` and `dayKey` in `format.ts`. Tests 60 -> 62. Stored data and formats unchanged.

## 0.2.0 (2026-11-28)

### Added
- Main network lists use the free public service (BlockCypher, cross-checked with Blockchair) **by default** when you have no main network server of your own: Watch only reads, and nothing is contacted before you add an address. One line says so with a one-tap "Turn off"; Settings, Servers shows the service first with "N of 100 free requests left this hour." and "The service sees the addresses you look up." With a server of your own, "Use this" adds it as a second server, so disagreements show.
- Within the allowance: one request per address (50 transactions; a longer history is anchored to the exact balance from one more request), the tip learned from the answers, one address at a time, and automatic refresh slowed to keep it near 60 requests an hour (at least every 5 minutes). When it runs out: "Paused to stay within the free service's limits. Resumes at ...", saved data stays on screen and no automatic refresh runs until then.
- Test network lists: Settings says there is no free public service for the test network.
- BlockCypher is mainnet only, keyless and called from the browser, so its free limits (100 requests an hour, 1000 a day) apply to the visitor's connection; the count is kept in `localStorage` and shared by every DogeJS page of the site. Every answer is checked by `@dogejs/backends` 0.3.0 (address, scripts, hash of every transaction), but confirmations are as the service reports them.
- `ChainSource.getAddressBalance` (optional) and `ServerHandle.historyLimit`. The history is now read before the tip (so the free service often answers the tip from it).
- `@dogejs/backends` pinned to 0.3.0. Tests 47 -> 56. Bundle `watch.js` 189,584 -> 227,329 bytes (the public-service client).

## 0.1.0 (2026-11-27)

First version: the logic behind Watch (`/watch/` on dogejs.com), a watch-only portfolio. It reads public addresses and never handles keys.

### Added
- Add one or many addresses (labels inline, live preview, mixed networks refused, pasted secrets cleared), import and export a JSON list.
- Dashboard with a total, a card per address with a sparkline, and combined activity with copy and explorer links. Address detail page with QR, copy, rename, remove, filters by direction and date, and a running balance.
- Balances are the sum of each address's history (sends use the inputs' previous outputs). If the history reaches 500 transactions, the confirmed balance is anchored to the server's unspent-output total and flagged.
- Several servers are asked in parallel. The first in the configured order is shown; differing confirmed balances (pending ignored) are shown side by side in a calm note, with "may be a block behind" when the tips differ. A server must match the list's network (genesis check); a mismatch is refused.
- Money is `bigint` koinu; rates are `bigint` in units of 1e-8. Currency defaults to DOGE only: no rate request is made until a fiat currency is chosen. A manual rate overrides CoinGecko.
- CSV export (date range, scope, ISO UTC plus local time with offset, fee, running balance, and "value at export-time rate" columns only when a rate exists).
- Explorer links from a template with `{txid}` and `{address}` or a plain site (default dogechain.com); the test network has its own optional template.
- Settings dialog, erase, refresh on demand and on an interval while the tab is visible, offline, no-server and did-not-answer states, a saved copy in `localStorage`.
- Demo: three simulated test-network addresses and two simulated servers that disagree on one address; nothing is saved.
- Tests: 47 (`test/watch.test.ts`).

### Changed (polish round, same day)
- Shared helpers (`shared/`) replace copies of the rate and server code; "Demo" pill, notices and copy flash shared with the other apps (`apps.css`).
- The demo currency select shows USD while the text says US dollars; the status chip says "No server yet" instead of "Updated just now" when no server is set; touch targets are 44px on narrow screens.
- `dist/watch.js` 188,027 to 189,584 bytes.
- `THIRD_PARTY_LICENSES` added.

### Known limits
- Never run against a real server (community servers did not answer): disagreement, history over 500 transactions and live rates were tested with fakes or not at all.
- Not tested in Safari or iOS.
