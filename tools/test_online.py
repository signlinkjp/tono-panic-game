#!/usr/bin/env python3
"""NIN×2 v0.5.1 — online integration + lag fairness checks against the real Realtime backend.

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

For the v0.5.1 lag work it also checks, without needing two devices:

  * a guest's own ninja moves from the local input before any snapshot, keeps a
    newer press when an older snapshot arrives, and takes the host's position
    when the two drift apart;
  * the wake grace: a remote player still holding is not caught at once, a
    release inside the window turns into a duck, a player still holding at the
    end is caught, and local/same-device play keeps the instant catch.
  In the real QR match it checks the guest's immediate reaction on a real page,
  the host's round-trip measurement, and a release that lands inside the grace.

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


def lag_prediction(browser):
    """Guest-side prediction on one page, with no transport at all: if the ninja
    moves, it can only be the local guess."""
    page = new_page(browser)
    assert page.evaluate("()=>!!window.NIN2Lag"), 'the lag helpers are not exposed'
    started = page.evaluate("""()=>{
      const ok = TONO.startRemote('morning-dojo', 2, 90, { mode: 'qr', guest: true, idx: 1 });
      TONO.G.phase = 'play';
      TONO.G.warden.state = 'away'; TONO.G.warden.nextAt = performance.now() + 1e9;
      return ok;
    }""")
    assert started, 'startRemote refused a free QR guest seat'
    assert page.evaluate('()=>TONO.G.players.length') == 2

    page.evaluate('()=>TONO.netLocal(1, "hold", true, 1)')
    assert page.evaluate('()=>TONO.G.players[1].held') is True, 'the guest press was not taken locally at once'
    time.sleep(0.12)
    moved = page.evaluate('()=>TONO.G.players[1].p')
    assert moved > 0.03, f'the guest ninja did not move from the local input: {moved}'

    page.evaluate('()=>TONO.netLocal(1, "hold", false, 2)')
    assert page.evaluate('()=>TONO.G.players[1].held') is False
    time.sleep(0.05)
    p1 = page.evaluate('()=>TONO.G.players[1].p')
    time.sleep(0.2)
    p2 = page.evaluate('()=>TONO.G.players[1].p')
    assert abs(p2 - p1) < 0.01, f'the guest kept walking after the release: {p1} -> {p2}'

    # A snapshot from before the press must not undo it; the one that carries it must.
    page.evaluate("""()=>{
      TONO.netLocal(1, 'hold', true, 5);
      const s = TONO.netSnapshot(); s.phase = 'play'; s.warden = 'away';
      s.players[1].held = false; s.players[1].p = TONO.G.players[1].p;
      TONO.applyRemote(s, { ack: 4 });
    }""")
    assert page.evaluate('()=>TONO.G.players[1].held') is True, 'an older snapshot undid the newer press'
    page.evaluate("""()=>{
      const s = TONO.netSnapshot(); s.phase = 'play'; s.warden = 'away';
      s.players[1].held = false; s.players[1].p = TONO.G.players[1].p;
      TONO.applyRemote(s, { ack: 5 });
    }""")
    assert page.evaluate('()=>TONO.G.players[1].held') is False, 'the host acknowledgement did not win'

    # A big divergence from the host snaps back; a small one is left alone.
    local_p = page.evaluate('()=>TONO.G.players[1].p')
    page.evaluate("""(localP)=>{
      const s = TONO.netSnapshot(); s.phase = 'play'; s.warden = 'away';
      s.players[1].p = Math.min(1, localP + 0.6);
      TONO.applyRemote(s, { ack: 99 });
    }""", local_p)
    time.sleep(0.12)
    snapped = page.evaluate('()=>TONO.G.players[1].p')
    assert abs(snapped - min(1, local_p + 0.6)) < 0.02, f'a large drift was not corrected: {snapped}'
    assert not page.errors, page.errors
    print('PASS guest prediction: instant local move, stale snapshot ignored, host drift corrected')


def lag_grace(browser):
    """Wake grace on the host page, and the untouched instant catch for local play."""
    page = new_page(browser)
    assert page.evaluate("""()=>{
      const ok = TONO.startMatch('morning-dojo', 2, 90, { mode: 'qr', guest: false, idx: 0 });
      TONO.G.phase = 'play';
      TONO.G.warden.state = 'away'; TONO.G.warden.nextAt = performance.now() + 1e9;
      return ok;
    }"""), 'host match did not start'

    # remote guest holds; eyes open -> deferred with a visible window
    page.evaluate('()=>TONO.netHold(1, true)')
    page.evaluate('()=>TONO.forceAlert()')
    time.sleep(0.02)
    grace = page.evaluate('()=>TONO.G.players[1].wakeGraceUntil - performance.now()')
    assert page.evaluate('()=>TONO.G.warden.state') == 'alert'
    assert page.evaluate('()=>TONO.G.players[1].caught') == 0, 'the guest was caught at once despite the grace'
    assert 200 < grace <= 560, f'wake grace is not in the 250-300 ms band (plus RTT): {grace}'

    page.evaluate('()=>TONO.netHold(1, false)')
    time.sleep(0.3)
    assert page.evaluate('()=>TONO.G.players[1].caught') == 0, 'a release inside the grace was still caught'
    assert page.evaluate('()=>TONO.G.players[1].hidden') is True, 'the guest did not duck after the release'
    assert page.evaluate('()=>TONO.G.players[1].wakeGraceUntil') == 0, 'the deferred judgement was not cleared'

    # the host's own seat is judged at once, as before
    page.evaluate('()=>{TONO.backToAway(); TONO.G.warden.nextAt = performance.now() + 1e9; TONO.netHold(0, true); TONO.forceAlert();}')
    time.sleep(0.02)
    assert page.evaluate('()=>TONO.G.players[0].caught') == 1, 'the host seat got a grace it must not have'
    assert page.evaluate('()=>TONO.G.players[0].wakeGraceUntil') == 0

    # still holding when the window runs out -> caught
    page.evaluate('()=>{TONO.backToAway(); TONO.G.warden.nextAt = performance.now() + 1e9; TONO.netHold(1, true); TONO.forceAlert();}')
    time.sleep(0.02)
    assert page.evaluate('()=>TONO.G.players[1].caught') == 0
    page.evaluate('()=>{TONO.G.players[1].wakeGraceUntil = performance.now() - 1;}')
    time.sleep(0.12)
    assert page.evaluate('()=>TONO.G.players[1].caught') == 1, 'a guest still holding at the end of the grace was not caught'

    # same-device play keeps the old severity: held at the wake = caught at once
    assert page.evaluate("""()=>{
      const ok = TONO.startMatch('morning-dojo', 4, 90);
      TONO.G.phase = 'play';
      TONO.G.warden.state = 'away'; TONO.G.warden.nextAt = performance.now() + 1e9;
      TONO.press(1); TONO.forceAlert();
      return ok;
    }"""), 'local match did not start'
    time.sleep(0.02)
    assert page.evaluate('()=>TONO.G.players[1].caught') == 1, 'local play lost its instant judgement'
    assert page.evaluate('()=>TONO.G.players[1].wakeGraceUntil') == 0
    assert not page.errors, page.errors
    page.screenshot(path=str(SHOTS / '00-lag-grace.png'))
    print('PASS wake grace: deferred remote catch, duck on release, catch on expiry, local unchanged')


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

    # the guest's own pad answers at once (local prediction), before a snapshot
    away(host)
    guest.dispatch_event('.pbtn[data-p="1"]', 'pointerdown', {'pointerId': 21, 'pointerType': 'touch', 'bubbles': True})
    assert guest.evaluate('()=>TONO.G.players[1].held') is True, 'the guest press did not take locally at once'
    time.sleep(0.06)
    early = guest.evaluate('()=>TONO.G.players[1].p')
    assert early > 0.004, f'the guest ninja did not react locally within 60 ms: {early}'
    guest.dispatch_event('.pbtn[data-p="1"]', 'pointerup', {'pointerId': 21, 'pointerType': 'touch', 'bubbles': True})
    time.sleep(0.2)

    # the host measures the round trip so the wake grace can follow the network
    host.wait_for_function('()=>Number.isFinite(NIN2Net.rttMs(1))', timeout=9000)
    rtt = host.evaluate('()=>NIN2Net.rttMs(1)')
    assert 0 <= rtt < 5000, f'round-trip measurement looks wrong: {rtt}'
    print(f'  round trip host→guest {rtt} ms → wake grace {host.evaluate("()=>NIN2Lag.wakeGraceMs(NIN2Net.rttMs(1))")} ms')

    # a release that lands during the grace is a duck, not a catch
    away(host)
    guest.dispatch_event('.pbtn[data-p="1"]', 'pointerdown', {'pointerId': 22, 'pointerType': 'touch', 'bubbles': True})
    time.sleep(0.3)
    assert host.evaluate('()=>TONO.G.players[1].held') is True, 'the host never saw the guest holding'
    host.evaluate('()=>TONO.forceAlert()')
    pending = host.evaluate('()=>TONO.G.players[1].wakeGraceUntil - performance.now()')
    assert pending > 150, f'the guest was not given a wake grace: {pending}'
    guest.dispatch_event('.pbtn[data-p="1"]', 'pointerup', {'pointerId': 22, 'pointerType': 'touch', 'bubbles': True})
    time.sleep(0.45)
    hc = host.evaluate('()=>TONO.G.players[1].caught')
    gc = guest.evaluate('()=>TONO.G.players[1].caught')
    assert hc == 0 and gc == 0, f'a release inside the grace was caught: host={hc} guest={gc}'
    away(host)
    time.sleep(0.2)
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
        lag_prediction(browser)
        lag_grace(browser)
        qr_match(browser)
        quick_match(browser)
        room_match(browser)
        disconnect(browser)
        browser.close()
    print('ALL ONLINE CHECKS PASSED')


if __name__ == '__main__':
    main()
