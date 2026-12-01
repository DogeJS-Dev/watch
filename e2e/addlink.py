#!/usr/bin/env python3
"""Browser test of Watch's "add from link" and QR scan (real Chrome through Playwright).

Run:   python3 e2e/addlink.py     (after `node build.mjs` and copying dist/watch.js to the site; serves SITE_DIR on
       WATCH_E2E_PORT, default 9367, with tools/strict_server.py when STRICT_SERVER is set, else python's http.server)
Proves: opening /watch/app/#add=<address>&name=... shows a confirmation card and contacts no chain service before
the tap; the fragment never reaches the web server; Add adds it and clears the address bar; Not now adds nothing;
invalid, wrong-network, hostile and secret input; an address already watched; 10-address cap; the scan button with
a stand-in BarcodeDetector and Chrome's fake camera; 390 (touch) and 1360; no console errors.
Screenshots: WATCH_E2E_SHOTS (default: watch-e2e-shots in the system temp folder).
"""
import json, os, re, socket, subprocess, sys, time
from playwright.sync_api import sync_playwright

PORT = int(os.environ.get('WATCH_E2E_PORT', 9367))
SITE_DIR = os.environ.get('SITE_DIR', '../website/site')
STRICT = os.environ.get('STRICT_SERVER', 'tools/strict_server.py')
SHOTS = os.environ.get('WATCH_E2E_SHOTS', os.path.join(__import__('tempfile').gettempdir(), 'watch-e2e-shots'))
PKG = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = f'http://127.0.0.1:{PORT}'
APP = f'{BASE}/watch/app/'
os.makedirs(SHOTS, exist_ok=True)
N = {'ok': 0, 'bad': 0}


def check(cond, what):
    N['ok' if cond else 'bad'] += 1
    print(('PASS ' if cond else 'FAIL ') + what, flush=True)


def addrs():
    code = ("import { generatePrivateKey, getPublicKey, p2pkhAddress, mainnet, testnet, encodeWif } from '@dogejs/core';"
            "const m = () => p2pkhAddress(getPublicKey(generatePrivateKey()), mainnet);"
            "process.stdout.write(JSON.stringify({ main: Array.from({ length: 14 }, m), test: p2pkhAddress(getPublicKey(generatePrivateKey()), testnet), wif: encodeWif(generatePrivateKey(), { network: mainnet }) }));")
    return json.loads(subprocess.run(['node', '--input-type=module', '-e', code], capture_output=True, text=True, cwd=PKG, check=True).stdout)


def server():
    s = socket.socket()
    if s.connect_ex(('127.0.0.1', PORT)) == 0:
        s.close()
        return None, None
    s.close()
    log = open(os.path.join(SHOTS, 'server.log'), 'w')
    cmd = [sys.executable, STRICT, SITE_DIR, str(PORT)] if os.path.exists(STRICT) else [sys.executable, '-m', 'http.server', str(PORT), '-d', SITE_DIR, '--bind', '127.0.0.1']
    p = subprocess.Popen(cmd, stdout=log, stderr=log)
    for _ in range(50):
        time.sleep(0.1)
        s = socket.socket()
        if s.connect_ex(('127.0.0.1', PORT)) == 0:
            s.close()
            return p, log
    raise SystemExit('server did not start')


def main():
    A = addrs()
    a, b = A['main'][0], A['main'][1]
    proc, log = server()
    try:
        with sync_playwright() as p:
            br = p.chromium.launch(channel='chrome', args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'])

            def ctx(w, h, seed=None, scan=None):
                mob = w < 500
                c = br.new_context(viewport={'width': w, 'height': h}, is_mobile=mob, has_touch=mob, device_scale_factor=2 if mob else 1)
                chain = []

                def route(r):
                    u = r.request.url
                    if u.startswith(BASE + '/'):
                        return r.continue_()
                    if 'blockcypher' in u or 'blockchair' in u:
                        chain.append(u)
                    r.abort()
                c.route('**/*', route)
                if seed is not None:
                    c.add_init_script("if(!sessionStorage.getItem('s')){sessionStorage.setItem('s','1');localStorage.setItem('dogejs.watch.list',%s);}" % json.dumps(json.dumps([{'address': x, 'label': l, 'addedAt': 1} for x, l in seed])))
                if scan:
                    c.add_init_script("window.BarcodeDetector = class { constructor() {} async detect() { return [{ rawValue: %s }]; } };" % json.dumps(scan))
                c.grant_permissions(['camera'], origin=BASE)
                pg = c.new_page()
                errs = []
                pg.on('pageerror', lambda e: errs.append(str(e)))
                pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'net::ERR_FAILED' not in m.text and 'Failed to load resource' not in m.text else None)
                pg.on('dialog', lambda d: (errs.append('dialog ' + d.message), d.dismiss()))
                return c, pg, chain, errs

            for w, h in ((390, 844), (1360, 900)):
                tag = f'{w}'
                tap = (lambda pg, s: pg.tap(s)) if w < 500 else (lambda pg, s: pg.click(s))
                # 1. one address with a name: card, nothing read before the tap, Add
                c, pg, chain, errs = ctx(w, h)
                docs = []
                pg.on('request', lambda r: docs.append(r.url) if r.resource_type == 'document' else None)
                pg.goto(APP + f'#add={a}&name=Paper%20vault')
                pg.wait_for_selector('#wa-link')
                check(pg.inner_text('#wa-link-h') == 'Add this address to your watch list?', f'{tag}: the card asks "Add this address to your watch list?"')
                check(pg.inner_text('#wa-link .wa-linkaddr').replace('\n', '') == a, f'{tag}: the address is shown in full')
                check(pg.locator('#wa-link .wa-linkaddr b').count() == 2, f'{tag}: its first and last characters are emphasised')
                check('Name: Paper vault' in pg.inner_text('#wa-link'), f'{tag}: the name from the link is shown')
                check(pg.evaluate("document.activeElement && document.activeElement.id") == 'wa-link-h', f'{tag}: focus is on the card')
                pg.wait_for_timeout(800)
                check(chain == [] and pg.evaluate("localStorage.getItem('dogejs.watch.list')") in (None, '[]'), f'{tag}: before the tap nothing is added and no chain service is asked ({chain[:1]})')
                check(all('#' not in u and a not in u for u in docs), f'{tag}: the page request carries no fragment and no address ({docs})')
                pg.screenshot(path=f'{SHOTS}/{tag}-card.png', full_page=w >= 500)
                tap(pg, '#wa-link-add')
                pg.wait_for_selector('.wa-ac')
                lst = json.loads(pg.evaluate("localStorage.getItem('dogejs.watch.list')"))
                check([(x['address'], x['label']) for x in lst] == [(a, 'Paper vault')], f'{tag}: Add puts it in the list with its name')
                check(pg.evaluate('location.hash') == '' and pg.url == APP, f'{tag}: the fragment is removed from the address bar ({pg.url})')
                pg.wait_for_timeout(1500)
                check(any('blockcypher.com' in u for u in chain), f'{tag}: only after the tap does Watch contact the free chain service (blocked by the test: {chain[:1]})')
                pg.screenshot(path=f'{SHOTS}/{tag}-added.png', full_page=w >= 500)
                # the same link again: already in the list
                pg.goto(APP + f'#add={a}')
                pg.wait_for_selector('#wa-link')
                check(pg.inner_text('#wa-link-h') == 'Nothing to add from this link' and 'Already in your list as “Paper vault”' in pg.inner_text('#wa-link'), f'{tag}: opening it again says it is already in the list')
                tap(pg, '#wa-link-no')
                check(pg.locator('#wa-link').count() == 0 and pg.evaluate('location.hash') == '', f'{tag}: OK closes the card and clears the fragment')
                check(not errs, f'{tag}: no console errors ({errs[:2]})')
                c.close()

                # 2. Not now
                c, pg, chain, errs = ctx(w, h)
                pg.goto(APP + f'#add={b}')
                pg.wait_for_selector('#wa-link')
                tap(pg, '#wa-link-no')
                pg.wait_for_timeout(300)
                check(pg.evaluate("localStorage.getItem('dogejs.watch.list')") in (None, '[]') and pg.evaluate('location.hash') == '' and chain == [], f'{tag}: Not now adds nothing, asks nothing, clears the fragment')
                check(pg.locator('#wa-first').count() == 1, f'{tag}: after Not now the usual first screen is there')
                pg.goto(APP + f'#add={b}'); pg.wait_for_selector('#wa-link')
                check(pg.locator('#wa-first').count() == 0, f'{tag}: while the card waits, it is the only action on an empty screen')
                c.close()

                # 3. invalid, wrong network, hostile name, several, cap
                c, pg, chain, errs = ctx(w, h)
                evil = '<img src=x onerror=alert(1)>'
                many = ','.join(A['main'][2:14])  # 12 addresses
                pg.goto(APP + '#add=' + ','.join(['notanaddress', A['test'], b]) + '&name=' + evil.replace(' ', '%20'))
                pg.wait_for_selector('#wa-link')
                txt = pg.inner_text('#wa-link')
                check('Not a Dogecoin address' in txt and 'test network address' in txt, f'{tag}: an invalid and a test network address are refused with a clear line')
                check(pg.locator('#wa-link img').count() == 0 and evil in txt and not errs, f'{tag}: a hostile name is shown as text only (no element, no alert)')
                pg.screenshot(path=f'{SHOTS}/{tag}-mixed.png', full_page=w >= 500)
                tap(pg, '#wa-link-add')
                pg.wait_for_selector('.wa-ac')
                lst = json.loads(pg.evaluate("localStorage.getItem('dogejs.watch.list')"))
                check([x['address'] for x in lst] == [b] and lst[0]['label'] == evil, f'{tag}: only the valid address is added, its name kept as plain text')
                pg.goto(APP + '#add=' + many)
                pg.wait_for_selector('#wa-link')
                check(pg.locator('#wa-link-capped').count() == 1 and pg.inner_text('#wa-link-add') == 'Add 10', f'{tag}: a link adds at most 10 addresses')
                c.close()

                # 4. a secret in the link
                c, pg, chain, errs = ctx(w, h)
                pg.goto(APP + '#add=' + A['wif'])
                pg.wait_for_selector('#wa-link-problem')
                check(pg.evaluate('location.hash') == '' and A['wif'] not in pg.content(), f'{tag}: a private key in a link is removed from the address bar at once and never shown')
                c.close()

                # 5. scan a QR code (stand-in BarcodeDetector, Chrome's fake camera)
                c, pg, chain, errs = ctx(w, h, scan='dogecoin:' + A['main'][13] + '?amount=1')
                pg.goto(APP)
                pg.wait_for_selector('#wa-first-scan')
                tap(pg, '#wa-first-scan')
                pg.wait_for_selector('.wa-ac', timeout=15000)
                lst = json.loads(pg.evaluate("localStorage.getItem('dogejs.watch.list')"))
                check([x['address'] for x in lst] == [A['main'][13]], f'{tag}: Scan a QR code reads a payment QR and adds its address')
                check(pg.evaluate("document.querySelector('#wa-scan').open") is False, f'{tag}: the camera window closes after a read')
                check(not errs, f'{tag}: no console errors ({errs[:2]})')
                c.close()
            br.close()
    finally:
        if proc:
            proc.terminate()
            log.close()
    if proc:
        srv = open(os.path.join(SHOTS, 'server.log')).read()
        check('#' not in srv and 'add=' not in srv, 'the web server log holds no fragment (the part after # never reaches it)')
    print(f"\nWATCH ADD-LINK E2E: {N['ok']} passed, {N['bad']} failed")
    sys.exit(1 if N['bad'] else 0)


if __name__ == '__main__':
    main()
