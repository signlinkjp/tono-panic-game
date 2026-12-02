#!/usr/bin/env python3
"""Chromium checks for NIN×2 v0.4.3.

Run from the project root:
    LD_LIBRARY_PATH=/workspace/.runtime/libs python3 tools/test_web.py

Serves the project on 127.0.0.1:8199, drives the real page at iPhone size and writes
screenshots to downloads/tono-panic-v4-shots/.

What v0.4.0 adds to the checks:
  * the title's treasure book (10 tiles, name + points, all loaded)
  * the reference's poster art and paper UI are what is actually painted
  * the reference pose set is wired in: two-frame sneak while moving, brake after a
    release, the fusuma/pillar/tatami/cling hide poses, smoke when out, win on deposit

What v0.3.0 added to the checks:
  * three stages on the title screen, and the noon 60/90/120 s choice
  * the warden is bigger, and on every stage and every player count the ninja's drawn
    area never touches the warden's drawn area (routes go round his left/right side)
  * the telegraph: ❗ window of 0.45–0.75 s, then 👀💢 judges "moving = caught",
    "still = hidden"
  * every sleep window is 1.2–8.0 s (sampled 300x, plus a live cycle)
  * the per-stage rules: scroll = clear, dango = no elimination, night = smoke out
"""
import os, sys, time, threading, functools
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SHOTS = ROOT.parents[1] / 'downloads' / 'tono-panic-v4-shots'
SHOTS.mkdir(parents=True, exist_ok=True)
PORT = 8199

HOLD = """(i)=>{const b=document.querySelectorAll('.pbtn')[i];
 b.dispatchEvent(new PointerEvent('pointerdown',{pointerId:10+i,pointerType:'touch',bubbles:true,cancelable:true,isPrimary:i===0}));}"""
RELEASE = """(i)=>{const b=document.querySelectorAll('.pbtn')[i];
 b.dispatchEvent(new PointerEvent('pointerup',{pointerId:10+i,pointerType:'touch',bubbles:true,cancelable:true}));}"""


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    handler = functools.partial(Quiet, directory=str(ROOT))
    httpd = ThreadingHTTPServer(('127.0.0.1', PORT), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def dock_check(page, expect, label, solo=False):
    m = page.evaluate("""()=>{
      const app=document.getElementById('app').getBoundingClientRect();
      const dock=document.getElementById('controls').getBoundingClientRect();
      const btns=[...document.querySelectorAll('.pbtn')].filter(b=>b.offsetParent).map(b=>{
        const r=b.getBoundingClientRect();
        return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom};});
      const panel=document.getElementById('soloPanel');
      return {app:{x:app.x,y:app.y,w:app.width,h:app.height},
              dock:{x:dock.x,y:dock.y,w:dock.width,h:dock.height,bottom:dock.bottom},
              btns, solo: !!panel && getComputedStyle(panel).display!=='none', vw:innerWidth, vh:innerHeight};
    }""")
    app, dock, btns, vw, vh = m['app'], m['dock'], m['btns'], m['vw'], m['vh']
    ratio = app['w'] / app['h']
    assert 0.42 <= ratio <= 0.61, f'{label}: app is not a portrait frame {app} ratio={ratio:.3f}'
    assert app['x'] >= -1 and app['x'] + app['w'] <= vw + 1, f'{label}: frame outside viewport'
    assert len(btns) == expect, f'{label}: {len(btns)} pads visible, expected {expect}'
    assert dock['bottom'] <= vh + 1, f'{label}: dock overflows the screen'
    assert dock['y'] >= vh * 0.4, f'{label}: dock is not in the lower half'
    for b in btns:
        assert b['x'] >= dock['x'] - 1 and b['right'] <= dock['x'] + dock['w'] + 1, f'{label}: pad outside dock {b}'
        assert b['y'] >= dock['y'] - 1 and b['bottom'] <= dock['bottom'] + 1, f'{label}: pad outside dock {b}'
        assert b['h'] >= 40, f'{label}: pad too short {b}'
    for i in range(len(btns)):
        for j in range(i + 1, len(btns)):
            a, b = btns[i], btns[j]
            overlap = (a['x'] < b['right'] - 1 and b['x'] < a['right'] - 1
                       and a['y'] < b['bottom'] - 1 and b['y'] < a['bottom'] - 1)
            assert not overlap, f'{label}: pads overlap'
    if expect == 4:
        rows = sorted({round(b['y']) for b in btns})
        assert len(rows) == 2, f'{label}: 4P dock should be 2x2, rows={rows}'
    if solo:
        assert m['solo'], f'{label}: solo score panel missing'
        assert btns[0]['w'] > 200, f'{label}: solo pad is not the big one'
    print(label, 'frame', {k: round(v) for k, v in app.items()}, 'dock', {k: round(v) for k, v in dock.items()})


def start(page, stage, players=1, seconds=None):
    page.click(f'.stage-card[data-stage="{stage}"]')
    page.click(f'#playerSeg button[data-p="{players}"]')
    if seconds:
        page.click(f'#timeSeg button[data-sec="{seconds}"]')
    page.click('#btnStart')
    page.wait_for_function('()=>TONO.G.phase==="play"', timeout=8000)
    page.wait_for_timeout(120)
    # keep the warden asleep while a test lines things up
    page.evaluate('()=>{TONO.G.warden.nextAt=performance.now()+1e9;}')


def extend(page, ms=120000):
    """Give the match a long clock so a slow check never trips the time-up screen."""
    page.evaluate('(ms)=>{TONO.G.endAt=performance.now()+ms;}', ms)


def rects(page, i=0):
    return page.evaluate("""(i)=>{
      const n=document.querySelectorAll('.ninja')[i].querySelector('.ninja__sprite').getBoundingClientRect();
      const w=document.getElementById('watcherImg').getBoundingClientRect();
      return {n:{l:n.left,t:n.top,r:n.right,b:n.bottom}, w:{l:w.left,t:w.top,r:w.right,b:w.bottom},
              stage:document.getElementById('stage').getBoundingClientRect().toJSON()};
    }""", i)


def overlap(a, b, tol=0.6):
    return min(a['r'], b['r']) - max(a['l'], b['l']) > tol and min(a['b'], b['b']) - max(a['t'], b['t']) > tol


PRO_STUB = """window.__pro={owned:false};
window.Capacitor={isNativePlatform:()=>true,Plugins:{NIN2Pro:{
 getProducts:async()=>({products:[{id:'jp.signlink.nin2.pro',displayPrice:'¥300',price:300,currencyCode:'JPY'}]}),
 entitlement:async()=>({purchased:window.__pro.owned,source:window.__pro.owned?'appstore':'none'}),
 purchase:async()=>{window.__pro.owned=true;return {purchased:true,source:'appstore'};},
 restore:async()=>({purchased:window.__pro.owned})}}};"""


def open_app(browser, pro=None):
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                              is_mobile=True, has_touch=True, locale='ja-JP')
    if pro is not None:
        ctx.add_init_script(PRO_STUB)
        if pro:
            ctx.add_init_script('window.__pro.owned=true;')
    page = ctx.new_page()
    page.goto(f'http://127.0.0.1:{PORT}/index.html', wait_until='load')
    page.click('#btnSkipOpening')
    page.wait_for_timeout(900)
    return ctx, page


def free_boundary_checks(browser):
    """No StoreKit: the web build locks night/quick/room and explains where to buy."""
    ctx, page = open_app(browser, pro=None)
    lock = page.locator('#nightLock').inner_text()
    assert 'PRO' in lock, f'web night stage is not marked PRO: {lock}'
    assert page.locator('.stage-card[data-stage="night-castle"]').get_attribute('class').find('locked') >= 0

    page.click('.stage-card[data-stage="night-castle"]')
    page.wait_for_timeout(250)
    assert page.locator('#proModal.show').count() == 1, 'locked night stage did not open the PRO sheet'
    assert page.locator('#proWeb').is_visible(), 'web purchase note missing'
    assert not page.locator('#proBuy').is_visible(), 'web build must not offer a purchase button'
    assert not page.locator('#proRestore').is_visible(), 'web build must not offer restore'
    assert page.evaluate('()=>TONO.UI.stageId') == 'morning-dojo', 'a locked stage was selected anyway'
    page.click('#proModal .modal-close')
    page.wait_for_timeout(150)

    page.click('#btnOnline')
    page.wait_for_timeout(250)
    page.click('#netQuick')
    page.wait_for_timeout(250)
    assert page.locator('#proModal.show').count() == 1, 'quick match was not gated on the web'
    assert page.locator('#onlineModal.show').count() == 1, 'online sheet should stay behind the PRO sheet'
    page.click('#proModal .modal-close')
    page.wait_for_timeout(150)
    page.click('#btnOnline')
    page.wait_for_timeout(150)
    page.click('#netCancel')
    page.wait_for_timeout(150)

    page.click('#btnOnline')
    page.click('#netQrCreate')
    page.wait_for_timeout(1200)
    link = page.locator('#netInvite').input_value()
    assert 'nin2qr=' in link, f'QR invite link missing: {link}'
    assert page.locator('#netQr svg').count() == 1, 'QR image was not drawn'
    page.click('#netCancel')
    page.wait_for_timeout(200)

    page.click('.stage-card[data-stage="morning-dojo"]')
    page.click('#btnStart')
    page.wait_for_function('()=>TONO.G.phase==="play"', timeout=8000)
    assert page.evaluate('()=>TONO.G.stageId') == 'morning-dojo'
    page.click('#btnQuit')
    ctx.close()
    print('FREE boundary: night/quick/room locked, QR available, WEB purchase note shown')


def purchase_unlock_check(browser):
    """A native purchase turns the lock into PRO at once and unlocks night."""
    ctx, page = open_app(browser, pro=False)
    assert 'PRO ✓' not in page.locator('#nightLock').inner_text()
    page.click('.stage-card[data-stage="night-castle"]')
    page.wait_for_timeout(250)
    assert page.locator('#proModal.show').count() == 1
    assert page.locator('#proBuy').is_visible(), 'native PRO sheet has no purchase button'
    assert page.locator('#proRestore').is_visible(), 'native PRO sheet has no restore button'
    assert not page.locator('#proWeb').is_visible(), 'native PRO sheet shows the web-only note'
    assert page.locator('#proPrice').inner_text() == '¥300', 'price did not come from StoreKit'
    page.click('#proBuy')
    page.wait_for_function('()=>document.querySelector("#nightLock").textContent.includes("PRO ✓")', timeout=8000)
    assert page.locator('#proOwned').is_visible(), 'owned line missing after purchase'
    assert not page.locator('#proBuy').is_visible(), 'buy button still shown after purchase'
    page.click('#proModal .modal-close')
    page.wait_for_timeout(150)
    page.click('.stage-card[data-stage="night-castle"]')
    page.wait_for_timeout(200)
    assert page.evaluate('()=>TONO.UI.stageId') == 'night-castle', 'night stayed locked after purchase'
    page.click('#btnStart')
    page.wait_for_function('()=>TONO.G.phase==="play"', timeout=8000)
    assert page.evaluate('()=>TONO.G.stageId') == 'night-castle'
    page.click('#btnQuit')
    ctx.close()
    print('PRO unlock: ¥300 purchase -> night unlocked and playable')


def run(pw):
    errors, logs = [], []
    browser = pw.chromium.launch(args=['--no-sandbox'])
    free_boundary_checks(browser)
    purchase_unlock_check(browser)
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                              is_mobile=True, has_touch=True, locale='ja-JP')
    ctx.add_init_script(PRO_STUB)
    ctx.add_init_script('window.__pro.owned=true;')
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
    page.on('console', lambda m: logs.append(f'{m.type}: {m.text}') if m.type in ('error', 'warning') else None)

    def shot(name):
        page.screenshot(path=str(SHOTS / f'{name}.png'))

    page.goto(f'http://127.0.0.1:{PORT}/index.html', wait_until='load')
    page.wait_for_timeout(900)

    # ---- opening -> title
    assert page.evaluate('()=>document.getElementById("opening").classList.contains("active")'), 'opening not shown'
    shot('01-opening')
    page.click('#btnSkipOpening')
    page.wait_for_timeout(700)
    assert page.locator('#titleScreen.active').count() == 1, 'title not shown'

    # ---- three stage cards, and the setup controls
    cards = page.eval_on_selector_all('.stage-card', 'els=>els.map(e=>({id:e.dataset.stage,on:e.classList.contains("on"),name:e.querySelector("b").textContent,diff:e.querySelector(".stage-card__diff").textContent}))')
    assert [c['id'] for c in cards] == ['morning-dojo', 'noon-temple', 'night-castle'], f'stage cards {cards}'
    assert all(c['name'] and c['diff'] for c in cards), f'stage card text missing {cards}'
    assert sum(c['on'] for c in cards) == 1, 'exactly one stage must be selected'
    print('stage cards', [(c['id'], c['name'], c['diff']) for c in cards])

    # ---- v0.4.0: the reference's paper UI and treasure book
    look = page.evaluate("""()=>({
      body:getComputedStyle(document.getElementById('app')).backgroundColor,
      stageBorder:getComputedStyle(document.getElementById('stage')).borderTopColor,
      hero:document.querySelector('.hero__art').complete && document.querySelector('.hero__art').naturalWidth,
      tiles:[...document.querySelectorAll('#collection .itemTile')].map(t=>({name:t.querySelector('b').textContent,
            pts:t.querySelector('small').textContent, img:t.querySelector('img').naturalWidth})),
      title:document.title}) """)
    assert look['body'] == 'rgb(249, 239, 216)', f'paper background missing: {look["body"]}'
    assert look['stageBorder'] == 'rgb(32, 45, 58)', f'navy stage frame missing: {look["stageBorder"]}'
    assert look['hero'] and look['hero'] >= 1000, f'title poster art did not load: {look["hero"]}'
    assert len(look['tiles']) == 10, f'treasure book has {len(look["tiles"])} tiles'
    assert all(t['name'] and t['pts'] and t['img'] for t in look['tiles']), f'treasure tile contents {look["tiles"]}'
    print('treasure book', [(t['name'], t['pts']) for t in look['tiles']][:4], '...')

    # noon offers 60/90/120 and shows the time row; the night hides it
    page.click('.stage-card[data-stage="noon-temple"]')
    page.wait_for_timeout(120)
    times = page.eval_on_selector_all('#timeSeg button', 'els=>els.filter(e=>e.offsetParent).map(e=>e.dataset.sec)')
    assert times == ['60', '90', '120'], f'noon time options {times}'
    shot('02-title-noon')
    page.click('.stage-card[data-stage="night-castle"]')
    page.wait_for_timeout(120)
    assert page.evaluate('()=>getComputedStyle(document.getElementById("timeRow")).display') == 'none', 'night should not offer a time choice'
    page.click('.stage-card[data-stage="morning-dojo"]')
    page.wait_for_timeout(120)
    shot('03-title-morning')

    # ---- how to play: six rules, filled in all twelve languages
    page.click('#btnHowto')
    page.wait_for_timeout(250)
    rules = page.eval_on_selector_all('#howtoModal .rules li', 'els=>els.map(e=>e.textContent)')
    assert len(rules) == 6 and all(len(r) > 8 for r in rules), f'rules not filled: {rules}'
    langs = page.eval_on_selector('#langSelect', 'el=>[...el.options].map(o=>o.value)')
    assert len(langs) == 12, f'language options {len(langs)}'
    for code in langs:
        page.evaluate('(c)=>TONO.setLang(c)', code)
        page.wait_for_timeout(50)
        text = ' '.join(page.eval_on_selector_all('#howtoModal .rules li', 'els=>els.map(e=>e.textContent)'))
        assert len(text) > 60, f'{code}: rules too short'
        # every language has to explain the three badge states, not just say "watch him"
        for badge in ('💤', '❗', '👀💢'):
            assert badge in text, f'{code}: how-to never shows {badge}'
        tap = page.evaluate('(c)=>I18N.t[c].tapAimDango', code)
        shared = [w for w in tap.replace('！', '').replace('!', '').split() if len(w) >= 4]
        if code == 'ja':
            assert 'タップ' in text, 'ja: how-to never mentions tapping'
    page.evaluate('()=>TONO.setLang("ja")')
    page.wait_for_timeout(120)
    shot('04-howto')
    page.click('#howtoModal .modal-close')

    # ---- settings: three text sizes and a live language switch
    page.click('#btnSettings')
    page.wait_for_timeout(200)
    sizes = {}
    for lvl in ('s', 'm', 'l'):
        page.click(f'#textSeg button[data-size="{lvl}"]')
        page.wait_for_timeout(60)
        sizes[lvl] = page.evaluate('()=>getComputedStyle(document.documentElement).fontSize')
    assert sizes == {'s': '26px', 'm': '30px', 'l': '34px'}, f'text sizes {sizes}'
    page.select_option('#langSelect', 'en')
    page.wait_for_timeout(120)
    assert 'Dawn Dojo' in page.locator('.stage-card').first.inner_text(), 'language switch did not repaint the stage cards'
    shot('05-settings')
    page.select_option('#langSelect', 'ja')
    page.wait_for_timeout(120)
    page.click('#textSeg button[data-size="s"]')
    page.wait_for_timeout(80)
    page.click('#settingsModal .modal-close')
    page.wait_for_timeout(150)

    # ======================= stages: layout + routes =======================
    stage_info = {
        'morning-dojo': {'label': 'dojo', 'warden': 'kunoichi'},
        'noon-temple': {'label': 'temple', 'warden': 'monk'},
        'night-castle': {'label': 'night', 'warden': 'lord'},
    }
    for sid, info in stage_info.items():
        for players in (1, 2, 3, 4):
            start(page, sid, players)
            dock_check(page, players, f'{info["label"]} {players}P', solo=players == 1)
            assert page.evaluate('()=>TONO.G.stageId') == sid, 'wrong stage running'

            # the warden is drawn bigger than the v0.2 lord (0.175 of the stage height)
            m = page.evaluate("""()=>{
              const s=document.getElementById('stage').getBoundingClientRect();
              const w=document.getElementById('watcherImg').getBoundingClientRect();
              const a=TONO.G.stage.aim;
              return {h:w.height/s.height, w:w.width/s.width,
                      wc:(w.left+w.width/2), sc:s.left+s.width/2,
                      lanes:TONO.G.geo.lanes, arrive:TONO.G.geo.arriveY,
                      box:TONO.wardenBox(), items:a.items||null};
            }""")
            assert m['h'] >= 0.21, f'{info["warden"]} is not enlarged: {m["h"]:.3f} of the stage height'
            assert abs(m['wc'] - m['sc']) < 2, 'warden is not centred'
            if players == 1:
                assert abs(m['lanes'][0] - 0.5) > 0.12, f'{info["label"]} 1P lane runs through the middle: {m["lanes"]}'
            print(f'{info["label"]} {players}P warden h={m["h"]:.3f} box={ {k: round(v,3) for k,v in m["box"].items()} } lanes={[round(x,3) for x in m["lanes"]]}')

            # walk the whole route and make sure the ninja's drawn area never touches the warden's
            for pi in range(players):
                bad = []
                for step in range(21):
                    page.evaluate('(a)=>TONO.setP(a[0],a[1])', [pi, step / 20])
                    r = rects(page, pi)
                    if overlap(r['n'], r['w']):
                        bad.append(round(step / 20, 2))
                assert not bad, f'{info["label"]} {players}P player {pi+1}: ninja overlaps the warden at p={bad}'
                # and never covers the warden's centre point
                for step in (0, 5, 10, 15, 20):
                    page.evaluate('(a)=>TONO.setP(a[0],a[1])', [pi, step / 20])
                    r = rects(page, pi)
                    cx = (r['w']['l'] + r['w']['r']) / 2
                    cy = (r['w']['t'] + r['w']['b']) / 2
                    assert not (r['n']['l'] < cx < r['n']['r'] and r['n']['t'] < cy < r['n']['b']), \
                        f'{info["label"]} {players}P player {pi+1} covers the warden centre at p={step/20}'
            if sid == 'noon-temple':
                assert page.locator('.slot--dango').count() == players
                assert page.locator('.slot--dango .slot__pts').all_text_contents() == [''] * players
            page.evaluate('()=>TONO.setP(0,1)')
            page.wait_for_timeout(150)
            if players in (1, 4) and sid in ('morning-dojo', 'night-castle'):
                shot(f'06-{info["label"]}-{players}p-aim')
            page.click('#btnQuit')
            page.wait_for_timeout(200)

    # ======================= telegraph =======================
    start(page, 'night-castle', 1)
    extend(page)
    page.evaluate('()=>TONO.setP(0,0.45)')
    page.evaluate(HOLD, 0)
    page.wait_for_timeout(120)

    # real holding moves the ninja at the designed speed (one-way trip 2.7 s)
    trip = page.evaluate('()=>1/TONO.DATA.moveSpeed')
    assert trip >= 2.2, f'the walk is too short: {trip:.2f}s'
    page.evaluate('()=>TONO.setP(0,0)')
    page.evaluate(HOLD, 0)
    page.wait_for_timeout(600)
    page.evaluate(RELEASE, 0)
    walked = page.evaluate('()=>TONO.G.players[0].p')
    assert 0.12 < walked < 0.36, f'holding for 0.6 s moved p to {walked:.2f}'
    print('one-way walk seconds', round(trip, 2), '| 0.6 s hold ->', round(walked, 3))
    page.evaluate('()=>TONO.setP(0,0.45)')
    page.evaluate(HOLD, 0)
    page.wait_for_timeout(100)

    # the badge is asleep and quiet
    assert page.evaluate('()=>document.getElementById("wBadge").dataset.state') == 'away', 'badge not in the asleep state'
    assert page.evaluate('()=>document.getElementById("wBadge").querySelector(".watcher__emoji").textContent') == '💤', 'sleep emoji missing'

    page.evaluate('()=>TONO.forceStir()')
    page.wait_for_timeout(90)
    st = page.evaluate("""()=>({state:TONO.G.warden.state, dur:TONO.G.warden.dur,
      emoji:document.getElementById('wEmoji').textContent,
      label:document.getElementById('wLabel').textContent,
      badge:document.getElementById('wBadge').dataset.state,
      warn:document.getElementById('stageWarn').className,
      ring:getComputedStyle(document.getElementById('wRing')).opacity})""")
    assert st['state'] == 'stir' and st['badge'] == 'stir', f'telegraph state {st}'
    assert st['emoji'] == '❗' and st['label'], f'telegraph badge not filled {st}'
    assert 'stir' in st['warn'], f'warning frame did not light up {st}'
    assert float(st['ring']) > 0.5, f'telegraph ring is not shown {st}'
    assert 550 <= st['dur'] <= 700, f'empty-handed castle must match temple: {st["dur"]}'
    shot('07-telegraph')

    # moving when the eyes open = caught
    page.evaluate('()=>TONO.forceAlert()')
    page.wait_for_timeout(160)
    assert page.evaluate('()=>TONO.G.players[0].caught') == 1, 'a moving ninja was not caught at 👀💢'
    assert page.evaluate('()=>document.getElementById("wBadge").dataset.state') == 'alert', 'alert badge missing'
    assert page.evaluate('()=>document.getElementById("wEmoji").textContent') == '👀💢', 'alert emoji missing'
    shot('08-alert-caught')
    page.evaluate(RELEASE, 0)

    # standing still is safe, and the ninja ducks out of sight
    page.wait_for_timeout(1400)
    page.evaluate('()=>{TONO.backToAway();TONO.G.players[0].caught=0;TONO.G.players[0].dead=false;TONO.G.players[0].p=0.5;}')
    page.wait_for_timeout(100)
    page.evaluate('()=>TONO.forceStir()')
    page.wait_for_timeout(80)
    page.evaluate(RELEASE, 0)          # letting go during ❗ = hide
    page.evaluate('()=>TONO.forceAlert()')
    page.wait_for_timeout(160)
    assert page.evaluate('()=>TONO.G.players[0].caught') == 0, 'a still ninja was caught'
    assert page.evaluate('()=>TONO.G.players[0].hidden') is True, 'a still ninja was not hidden'
    assert page.evaluate('()=>document.querySelector(".ninja__hiddenbadge").textContent').strip() != '', 'hidden badge text missing'
    shot('09-alert-hidden')

    # ---- v0.4.0 pose set: two-frame sneak, brake, and the reference's hide poses
    page.evaluate('()=>{TONO.backToAway();const p=TONO.G.players[0];p.caught=0;p.dead=false;p.hidden=false;p.held=false;p.p=0.2;}')
    page.wait_for_timeout(80)
    page.evaluate(HOLD, 0)
    frames = set()
    for _ in range(7):
        page.wait_for_timeout(105)
        frames.add(page.evaluate('()=>document.querySelector(".ninja__sprite").src.split("/").pop()'))
    assert frames <= {'ninja-black-sneak.webp', 'ninja-black-sneak2.webp'}, f'walking frames {frames}'
    assert len(frames) == 2, f'two-frame walk is not animating: {frames}'
    page.evaluate(RELEASE, 0)
    page.wait_for_timeout(40)
    assert 'brake' in page.evaluate('()=>document.querySelector(".ninja__sprite").src'), 'no brake pose after release'
    for pv, want in ((0.12, 'fusuma'), (0.5, 'pillar'), (0.86, 'tatami')):
        page.evaluate('(v)=>{const p=TONO.G.players[0];p.p=v;p.hidden=true;p.held=false;p.pose=null;TONO.render();}', pv)
        page.wait_for_timeout(60)
        src = page.evaluate('()=>document.querySelector(".ninja__sprite").src.split("/").pop()')
        assert want in src, f'p={pv}: hide pose {src}, expected {want}'
    page.evaluate('()=>{const p=TONO.G.players[0];p.hidden=false;}')
    print('pose set ok:', sorted(frames))

    # ---- every sleep window is 1.2 s .. 8.0 s
    gaps = page.evaluate('()=>{const a=[];for(let i=0;i<300;i++)a.push(TONO.sleepGap());return a}')
    assert min(gaps) >= 1200 and max(gaps) <= 8000, f'sleep window out of 1.2-8.0 s: {min(gaps)}..{max(gaps)}'
    spread = max(gaps) - min(gaps)
    assert spread > 5000, f'sleep window is not random enough: spread {spread}'
    print('sleep window ms', round(min(gaps)), '..', round(max(gaps)), 'mean', round(sum(gaps) / len(gaps)))

    # a live cycle: after he goes back to sleep the next stir starts within 8 s
    page.evaluate('()=>{TONO.backToAway();}')
    wait_ms = page.evaluate('()=>Math.round(TONO.G.warden.nextAt - performance.now())')
    assert 0 < wait_ms <= 8000, f'next wake is {wait_ms} ms away'
    page.wait_for_function('()=>TONO.G.warden.state!=="away"', timeout=9000)
    print('live wake after', wait_ms, 'ms')
    page.click('#btnQuit')
    page.wait_for_timeout(250)

    # ======================= per-stage rules =======================
    # morning: tap the scroll, carry it home -> one clear
    start(page, 'morning-dojo', 1)
    extend(page)
    page.evaluate('()=>TONO.setP(0,1)')
    page.wait_for_timeout(120)
    page.click('.slot[data-aim="scroll0"]')
    page.wait_for_timeout(150)
    assert page.evaluate('()=>TONO.G.players[0].carrying') == 'scroll0', 'scroll was not taken'
    page.evaluate('()=>TONO.setP(0,0)')
    page.run_for_timeout if False else None
    page.evaluate(HOLD, 0)
    page.evaluate('()=>{TONO.G.players[0].p=0.0002;}')
    page.wait_for_function('()=>TONO.G.players[0].score>0', timeout=5000)
    page.evaluate(RELEASE, 0)
    assert page.evaluate('()=>TONO.G.players[0].score') == 1, 'scroll clear did not score'
    assert 'win' in page.evaluate('()=>document.querySelector(".ninja__sprite").src'), 'no win pose after banking'
    shot('10-dojo-clear')
    # caught in the dojo only sends you back to the start
    page.evaluate('()=>{TONO.setP(0,0.6);}')
    page.evaluate(HOLD, 0)
    page.wait_for_timeout(120)
    page.evaluate('()=>TONO.forceAlert()')
    page.wait_for_timeout(150)
    page.evaluate(RELEASE, 0)
    assert page.evaluate('()=>TONO.G.players[0].dead') is False, 'dojo eliminated the player'
    assert page.evaluate('()=>TONO.G.players[0].p') < 0.05, 'dojo did not send the player back to the start'
    # the stage's best record is kept and shown on the title again
    page.evaluate('()=>TONO.endMatch()')
    page.wait_for_timeout(1300)
    page.click('#btnChangeMode')
    page.wait_for_timeout(250)
    assert page.evaluate('()=>document.getElementById("bestScore").textContent') == '1', 'stage best record was not saved'

    # noon: 60 s selectable, dango eaten, no elimination, dango banked
    start(page, 'noon-temple', 1, seconds=60)
    assert page.evaluate('()=>TONO.G.seconds') == 60, 'the 60 s limit was not applied'
    assert page.evaluate('()=>Math.round(TONO.G.timeLeft)') <= 60, 'time limit not 60 s'
    extend(page)
    page.evaluate('()=>TONO.setP(0,1)')
    page.wait_for_timeout(120)
    page.click('.slot--dango')
    page.wait_for_timeout(150)
    assert page.evaluate('()=>TONO.G.players[0].carrying') == 'dango0', 'dango was not taken'
    page.evaluate('()=>{TONO.G.players[0].p=0.0002;}')
    page.evaluate(HOLD, 0)
    page.wait_for_function('()=>TONO.G.players[0].score>0', timeout=5000)
    page.evaluate(RELEASE, 0)
    assert page.evaluate('()=>TONO.G.players[0].score') == 1, 'dango count did not go up'
    # being seen while carrying: confiscated, back to the start, never eliminated
    page.evaluate('()=>{TONO.setP(0,0.5);}')
    page.evaluate(HOLD, 0)
    page.wait_for_timeout(120)
    page.evaluate('()=>TONO.forceAlert()')
    page.wait_for_timeout(150)
    page.evaluate(RELEASE, 0)
    assert page.evaluate('()=>TONO.G.players[0].dead') is False, 'temple eliminated the player'
    assert page.evaluate('()=>TONO.G.players[0].p') < 0.05, 'temple did not return the player to the start'
    shot('11-temple-caught')
    page.click('#btnQuit')
    page.wait_for_timeout(200)

    # v0.4.3: shared castle level, immediate high-loot frequency and fallback.
    start(page, 'night-castle', 2)
    extend(page)
    assert page.evaluate('()=>TONO.G.alert') == 1
    page.evaluate('()=>{TONO.setP(0,1);TONO.tapAim(3);}')
    assert page.evaluate('()=>TONO.G.players[0].carrying') == 'vase'
    assert page.evaluate('()=>TONO.G.alert') == 2
    page.evaluate('()=>{TONO.setP(1,1);TONO.tapAim(9);}')
    assert page.evaluate('()=>TONO.G.players[1].carrying') == 'dragon'
    assert page.evaluate('()=>TONO.G.alert') == 3
    assert page.evaluate('()=>TONO.G.warden.nextAt-performance.now()') <= 1200
    assert page.evaluate('()=>Array.from({length:30},()=>TONO.stirMs()).every(v=>v>=240&&v<=360)')
    assert page.evaluate('()=>Array.from({length:30},()=>TONO.sleepGap()).every(v=>v>=650&&v<=2600)')
    page.evaluate('()=>{TONO.G.players[1].p=0.0001;TONO.press(1);}')
    page.wait_for_function('()=>TONO.G.players[1].score===1500', timeout=2000)
    page.evaluate('()=>TONO.release(1)')
    assert page.evaluate('()=>TONO.G.alert') == 2
    page.evaluate('()=>{TONO.G.players[0].p=0.0001;TONO.press(0);}')
    page.wait_for_function('()=>TONO.G.players[0].score===350', timeout=2000)
    page.evaluate('()=>TONO.release(0)')
    assert page.evaluate('()=>TONO.G.alert') == 1
    page.click('#btnQuit')
    page.wait_for_timeout(200)

    # night: treasure points, two catches = smoke
    start(page, 'night-castle', 2)
    extend(page)
    page.evaluate('()=>TONO.setP(0,1)')
    page.wait_for_timeout(120)
    page.click('.slot[data-aim="shuriken"]')
    page.wait_for_timeout(150)
    assert page.evaluate('()=>TONO.G.players[0].carrying') == 'shuriken', 'treasure was not taken'
    page.evaluate('()=>{TONO.G.players[0].p=0.0002;}')
    page.evaluate(HOLD, 0)
    page.wait_for_function('()=>TONO.G.players[0].score>0', timeout=5000)
    page.evaluate(RELEASE, 0)
    assert page.evaluate('()=>TONO.G.players[0].score') == 400, 'shuriken points not banked'
    for n in (1, 2):
        page.evaluate('()=>{TONO.G.players[0].stunnedUntil=0;TONO.setP(0,0.6);}')
        page.evaluate(HOLD, 0)
        page.wait_for_timeout(110)
        page.evaluate('()=>TONO.forceAlert()')
        page.wait_for_timeout(150)
        page.evaluate(RELEASE, 0)
        page.wait_for_timeout(1500)
    assert page.evaluate('()=>TONO.G.players[0].dead') is True, 'two catches did not eliminate'
    assert 'smoke' in page.evaluate('()=>document.querySelector(".ninja__sprite").src'), 'no smoke pose when out'
    assert page.evaluate('()=>document.querySelectorAll(".puff--smoke").length') > 0 or page.evaluate('()=>document.querySelectorAll(".ninja.dead").length') > 0, 'no smoke effect'
    shot('12-night-eliminated')
    page.evaluate('()=>TONO.endMatch()')
    page.wait_for_timeout(1300)
    assert page.locator('#resultScreen.active').count() == 1, 'result screen missing'
    assert '夜のお城侵入' in page.locator('#resultStage').inner_text(), 'result does not name the stage'
    shot('13-result')
    page.click('#btnChangeMode')
    page.wait_for_timeout(250)

    # ======================= landscape + XL text =======================
    start(page, 'night-castle', 4)
    page.set_viewport_size({'width': 844, 'height': 390})
    page.wait_for_timeout(400)
    dock_check(page, 4, 'landscape 4P')
    shot('14-landscape')
    page.set_viewport_size({'width': 390, 'height': 844})
    page.wait_for_timeout(300)

    page.evaluate("()=>{localStorage.setItem('tono_settings_v1',JSON.stringify({lang:'ja',text:'l',textScaleVersion:2,bgm:false,se:false,voice:false,vibrate:false,reduceMotion:false}))}")
    page.reload()
    page.wait_for_timeout(800)
    page.click('#btnSkipOpening')
    page.wait_for_timeout(400)
    over = page.evaluate("()=>({sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth})")
    assert over['sw'] <= over['cw'] + 1, f'title overflows at XL text {over}'
    shot('15-title-xxl')
    start(page, 'noon-temple', 4, seconds=120)
    dock_check(page, 4, 'temple 4P XL')
    bar = page.evaluate("""()=>{const t=document.querySelector('.topbar');
      return {sw:t.scrollWidth, cw:t.clientWidth};}""")
    assert bar['sw'] <= bar['cw'] + 2, f'top bar overflows at XL text {bar}'
    for pi in range(4):
        r = rects(page, pi)
        for step in range(0, 21, 2):
            page.evaluate('(a)=>TONO.setP(a[0],a[1])', [pi, step / 20])
            r2 = rects(page, pi)
            assert not overlap(r2['n'], r2['w']), f'XL temple 4P: ninja {pi+1} overlaps the warden at p={step/20}'
    shot('16-temple-4p-xxl')
    page.click('#btnQuit')
    page.wait_for_timeout(200)

    # ======================= audio =======================
    page.evaluate('()=>TONO.setLang("ja")')
    page.click('.stage-card[data-stage="noon-temple"]')
    page.click('#btnStart')
    page.wait_for_timeout(2600)
    audio = page.evaluate("""async()=>{
      const keys=['monk-stir','monk-turn','kuno-stir','kuno-turn','yawn','wake'];
      const out={};
      for(const k of keys){const b=await Audio.loadVoice(k); out[k]=b?Math.round(b.duration*100)/100:null;}
      Audio.setStage('noon-temple'); Audio.setStage('morning-dojo');
      return {state:Audio.state, clips:out, unlocked:Audio.unlocked, running:!!!document.hidden};
    }""")
    print('audio', audio)
    assert audio['state'] == 'running', 'AudioContext not running after a gesture'
    assert all(v for v in audio['clips'].values()), f'voice clips failed to decode: {audio}'
    page.click('#btnQuit')
    page.wait_for_timeout(200)

    print('console warnings/errors:', [l for l in logs][:6])
    print('page errors:', errors)
    assert not errors, f'page errors: {errors}'
    ctx.close()
    browser.close()


def main():
    os.environ.setdefault('LD_LIBRARY_PATH', '/workspace/.runtime/libs')
    serve()
    time.sleep(0.4)
    with sync_playwright() as pw:
        run(pw)
    print('ALL CHECKS PASSED')


if __name__ == '__main__':
    main()
