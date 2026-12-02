#!/usr/bin/env python3
"""NIN×2 v0.5.0 — online integration checks against the real Realtime backend.

Run from the project root:
    LD_LIBRARY_PATH=/workspace/.runtime/libs python3 tools/test_online.py

Two or three real Chromium pages join the production Supabase Realtime project
(topic names nin2-*), exactly as two phones would. The test covers:

  * QR match (FREE, 2 players): lobby, start, both sides moving, a guest
    grabbing a scroll and depositing it (score sync), and the end screen on
    both sides.
  * Quick match (PRO): two clients pair through presence and start.
  * Room (PRO, 3 players): 6-character code, roster of 3, all players play.
  * Disconnect: a guest leaving mid-match brings the host back with a notice.

Screenshots go to downloads/tono-v050-shots/.
"""
import functools
import re
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SHOTS = ROOT.parents[1] / 'downloads' / 'tono-v050-shots'
SHOTS.mkdir(parents=True, exist_ok=True)
PORT = 8198
URL = f'http://127.0.0.1:{PORT}/index.html'

PRO_STUB = """window.__pro={owned:true};
window.Capacitor={isNativePlatform(){return true;},Plugins:{NIN2Pro:{
 getProducts:async()=>({products:[{id:'jp.signlink.nin2.pro',displayPrice:'¥300',price:300,currencyCode:'JPY'}]}),
 entitlement:async()=>({purchased:window.__pro.owned,source:'appstore'}),
 purchase:async()=>{window.__pro.owned=true;return {purchased:true,source:'appstore'};},
 restore:async()=>({purchased:window.__pro.owned})}}};"""


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    httpd = ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def new_page(browser, pro=True):
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                              is_mobile=True, has_touch=True, locale='ja-JP')
    if pro:
        ctx.add_init_script(PRO_STUB)
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(URL, wait_until='load')
    page.click('#btnSkipOpening')
    page.wait_for_timeout(1000)
    page.errors = errors
    return page


def local(link):
    return link.replace('https://signlinkjp.github.io/tono-panic-game/', f'http://127.0.0.1:{PORT}/')


def status(page):
    return page.locator('#netStatus').inner_text()


def away(page):
    """Keep the warden asleep for the rest of the check (no random wake mid-test)."""
    page.evaluate('()=>{TONO.G.warden.nextAt=performance.now()+1e9;TONO.backToAway();}')


def qr_match(browser):
    host = new_page(browser)
    host.click('#btnOnline')
    host.wait_for_timeout(200)
    host.click('#netQrCreate')
    host.wait_for_timeout(1500)
    link = host.locator('#netInvite').input_value()
    assert 'nin2qr=' in link, link
    assert host.locator('#netQr svg').count() == 1, 'QR image missing'

    guest = new_page(browser)
    guest.goto(local(link), wait_until='load')
    guest.click('#btnSkipOpening')
    guest.wait_for_timeout(1200)
    assert guest.locator('#netJoinInvite').is_visible(), 'invite button missing on the guest'
    guest.click('#netJoinInvite')
    guest.wait_for_timeout(2200)

    assert '待っています' in status(host) or '全員' in status(host), status(host)
    assert not host.locator('#netStart').is_disabled(), 'host start stayed disabled'
    assert 'ホスト' in status(guest), status(guest)
    host.screenshot(path=str(SHOTS / '01-lobby-host.png'))
    guest.screenshot(path=str(SHOTS / '02-lobby-guest.png'))

    host.click('#netStart')
    host.wait_for_function('()=>TONO.G.phase==="play"', timeout=9000)
    guest.wait_for_function('()=>TONO.G.phase==="play"', timeout=9000)
    assert host.evaluate('()=>TONO.G.players.length') == 2
    assert guest.evaluate('()=>TONO.G.network.idx') == 1

    # host moves; the guest draws the host's ninja from snapshots
    away(host)
    host.dispatch_event('.pbtn[data-p="0"]', 'pointerdown', {'pointerId': 11, 'pointerType': 'touch', 'bubbles': True})
    time.sleep(0.9)
    host.dispatch_event('.pbtn[data-p="0"]', 'pointerup', {'pointerId': 11, 'pointerType': 'touch', 'bubbles': True})
    time.sleep(0.4)
    hp = host.evaluate('()=>TONO.G.players[0].p')
    gp = guest.evaluate('()=>TONO.G.players[0].p')
    assert 0.2 < hp < 0.6, f'host did not move: {hp}'
    assert abs(hp - gp) < 0.12, f'guest view is not following the host: {hp} vs {gp}'

    # the guest walks, grabs a scroll and deposits it; both scores become 1
    away(host)
    guest.dispatch_event('.pbtn[data-p="1"]', 'pointerdown', {'pointerId': 12, 'pointerType': 'touch', 'bubbles': True})
    time.sleep(0.7)
    guest.dispatch_event('.pbtn[data-p="1"]', 'pointerup', {'pointerId': 12, 'pointerType': 'touch', 'bubbles': True})
    time.sleep(0.3)
    away(host)
    host.evaluate('()=>TONO.setP(1,0.999)')
    time.sleep(0.2)
    guest.click('.slot')
    time.sleep(0.5)
    assert host.evaluate('()=>TONO.G.players[1].carrying') == 'scroll0', 'host did not accept the guest grab'
    away(host)
    guest.dispatch_event('.pbtn[data-p="1"]', 'pointerdown', {'pointerId': 13, 'pointerType': 'touch', 'bubbles': True})
    time.sleep(3.1)
    guest.dispatch_event('.pbtn[data-p="1"]', 'pointerup', {'pointerId': 13, 'pointerType': 'touch', 'bubbles': True})
    time.sleep(0.6)
    hs = host.evaluate('()=>TONO.G.players[1].score')
    gs = guest.evaluate('()=>TONO.G.players[1].score')
    assert hs == 1 and gs == 1, f'score did not sync: host={hs} guest={gs}'
    host.screenshot(path=str(SHOTS / '03-match-host.png'))
    guest.screenshot(path=str(SHOTS / '04-match-guest.png'))

    # ending on the host shows the result on both devices
    host.evaluate('()=>{TONO.G.endAt=performance.now()+700;}')
    time.sleep(2.6)
    assert host.locator('#resultScreen.active').count() == 1, 'host result missing'
    assert guest.locator('#resultScreen.active').count() == 1, 'guest result missing'
    assert not host.errors, host.errors
    assert not guest.errors, guest.errors
    print('PASS QR match 2P: move, grab, deposit, score sync, end sync')


def quick_match(browser):
    a = new_page(browser)
    b = new_page(browser)
    for page in (a, b):
        page.click('#btnOnline')
        page.wait_for_timeout(150)
    a.click('#netQuick')
    b.click('#netQuick')
    # The smaller random id becomes the host; wait on whichever page won that role.
    host = guest = None
    for _ in range(60):
        roles = (a.evaluate('()=>NIN2Net.state()?.role'), b.evaluate('()=>NIN2Net.state()?.role'))
        if roles == ('host', 'guest'):
            host, guest = a, b
            break
        if roles == ('guest', 'host'):
            host, guest = b, a
            break
        time.sleep(0.25)
    assert host is not None, 'the two clients never paired'
    host.wait_for_function('()=>{const s=document.querySelector("#netStart");return s&&!s.hidden&&!s.disabled;}', timeout=12000)
    assert '全員' in status(host) or 'All' in status(host), status(host)
    host.click('#netStart')
    for page in (host, guest):
        page.wait_for_function('()=>TONO.G.phase==="play"', timeout=9000)
        assert page.evaluate('()=>TONO.G.players.length') == 2
    assert guest.evaluate('()=>TONO.G.network.idx') == 1
    host.screenshot(path=str(SHOTS / '05-quick.png'))
    assert not a.errors and not b.errors, (a.errors, b.errors)
    print('PASS quick match: presence pairing, host start, guest joined')


def room_match(browser):
    host = new_page(browser)
    host.click('#btnOnline')
    host.wait_for_timeout(200)
    host.click('#netCount button[data-n="3"]')
    host.click('#netRoomCreate')
    host.wait_for_timeout(1500)
    link = host.locator('#netInvite').input_value()
    code = re.search(r'nin2room=([a-z0-9]+)', link).group(1)
    assert len(code) == 6, code

    guests = []
    for _ in range(2):
        g = new_page(browser)
        g.click('#btnOnline')
        g.fill('#netCode', code)
        g.click('#netRoomJoin')
        g.wait_for_timeout(1700)
        guests.append(g)

    assert not host.locator('#netStart').is_disabled(), f'room never filled: {status(host)}'
    assert all('ホスト' in status(g) for g in guests), [status(g) for g in guests]
    host.click('#netStart')
    for page in [host] + guests:
        page.wait_for_function('()=>TONO.G.phase==="play"', timeout=9000)
        assert page.evaluate('()=>TONO.G.players.length') == 3
    assert [g.evaluate('()=>TONO.G.network.idx') for g in guests] == [1, 2]
    host.screenshot(path=str(SHOTS / '06-room-3p-host.png'))
    guests[-1].screenshot(path=str(SHOTS / '07-room-3p-guest.png'))
    assert not host.errors and all(not g.errors for g in guests), (host.errors, [g.errors for g in guests])
    print('PASS room: 6-character code, 3 players, all entered play')


def disconnect(browser):
    host = new_page(browser)
    host.click('#btnOnline')
    host.wait_for_timeout(200)
    host.click('#netQrCreate')
    host.wait_for_timeout(1500)
    link = host.locator('#netInvite').input_value()
    guest = new_page(browser)
    guest.goto(local(link), wait_until='load')
    guest.click('#btnSkipOpening')
    guest.wait_for_timeout(1200)
    guest.click('#netJoinInvite')
    host.wait_for_function('()=>{const b=document.querySelector("#netStart");return b&&!b.hidden&&!b.disabled;}', timeout=15000)
    host.click('#netStart')
    host.wait_for_function('()=>TONO.G.phase==="play"', timeout=9000)
    guest.wait_for_function('()=>TONO.G.phase==="play"', timeout=9000)
    guest.evaluate('()=>NIN2Net.leave()')
    host.wait_for_timeout(1000)
    assert host.locator('#titleScreen.active').count() == 1, 'host did not leave the match'
    assert host.locator('#onlineModal.show').count() == 1, 'host did not return to the online sheet'
    assert '退出' in status(host), status(host)
    host.screenshot(path=str(SHOTS / '08-disconnect.png'))
    assert not host.errors, host.errors
    print('PASS disconnect: guest leaves, host stops the match and explains it')


def main():
    serve()
    time.sleep(0.4)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=['--no-sandbox'])
        qr_match(browser)
        quick_match(browser)
        room_match(browser)
        disconnect(browser)
        browser.close()
    print('ALL ONLINE CHECKS PASSED')


if __name__ == '__main__':
    main()
