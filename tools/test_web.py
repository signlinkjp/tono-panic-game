#!/usr/bin/env python3
"""Chromium checks for TONO PANIC!! v0.2.0.

Run from the project root:
    LD_LIBRARY_PATH=/workspace/.runtime/libs python3 tools/test_web.py [chromium]

Serves the project on 127.0.0.1:8199, drives the real page at iPhone size and writes
screenshots to downloads/tono-panic-v2-shots/.
"""
import os, sys, json, threading, functools, time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SHOTS = ROOT.parents[1] / 'downloads' / 'tono-panic-v2-shots'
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
    assert app['x'] >= -1 and app['x'] + app['w'] <= vw + 1, f'{label}: frame outside viewport {app} vw={vw}'
    assert app['y'] >= -1 and app['y'] + app['h'] <= vh + 1, f'{label}: frame taller than viewport {app} vh={vh}'
    assert len(btns) == expect, f'{label}: {len(btns)} pads visible, expected {expect}'
    assert dock['bottom'] <= vh + 1, f'{label}: dock overflows the screen {dock} vh={vh}'
    assert dock['y'] >= vh * 0.4, f'{label}: dock is not in the lower half {dock} vh={vh}'
    for b in btns:
        assert b['x'] >= dock['x'] - 1 and b['right'] <= dock['x'] + dock['w'] + 1, f'{label}: pad outside dock {b} {dock}'
        assert b['y'] >= dock['y'] - 1 and b['bottom'] <= dock['bottom'] + 1, f'{label}: pad outside dock {b} {dock}'
        assert b['x'] >= app['x'] - 1 and b['right'] <= app['x'] + app['w'] + 1, f'{label}: pad outside frame {b} {app}'
        assert b['h'] >= 40, f'{label}: pad too short {b}'
    for i in range(len(btns)):
        for j in range(i + 1, len(btns)):
            a, b = btns[i], btns[j]
            overlap = (a['x'] < b['right'] - 1 and b['x'] < a['right'] - 1
                       and a['y'] < b['bottom'] - 1 and b['y'] < a['bottom'] - 1)
            assert not overlap, f'{label}: pads overlap {a} {b}'
    if expect == 4:
        rows = sorted({round(b['y']) for b in btns})
        assert len(rows) == 2, f'{label}: 4P dock should be 2x2, rows={rows}'
    if solo:
        assert m['solo'], f'{label}: solo score panel missing'
        assert btns[0]['w'] > 200, f'{label}: solo pad is not the big one {btns[0]}'
    print(label, 'frame', {k: round(v) for k, v in app.items()},
          'dock', {k: round(v) for k, v in dock.items()}, 'solo', m['solo'])


def start_mode(page, mode, wait=2500):
    page.click(f'.mode-btn[data-mode="{mode}"]')
    page.wait_for_timeout(wait)
    assert page.evaluate('()=>TONO.G.phase') == 'play', 'match did not start'


def freeze_lord(page):
    page.evaluate('()=>{TONO.G.lord.phase="sleep";TONO.G.lord.nextWake=performance.now()+1e9;}')


def run(pw):
    errors, logs = [], []
    browser = pw.chromium.launch(args=['--no-sandbox'])
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                              is_mobile=True, has_touch=True, locale='ja-JP')
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
    page.on('console', lambda m: logs.append(f'{m.type}: {m.text}') if m.type in ('error', 'warning') else None)

    def shot(name):
        page.screenshot(path=str(SHOTS / f'{name}.png'))

    page.goto(f'http://127.0.0.1:{PORT}/index.html', wait_until='load')
    page.wait_for_timeout(1100)

    # ---- opening cutscene
    assert page.evaluate('()=>document.getElementById("opening").classList.contains("active")'), 'opening not shown'
    assert page.locator('#btnSkipOpening').is_visible(), 'skip button missing'
    shot('01-opening')
    page.click('#btnSkipOpening')
    page.wait_for_timeout(700)
    assert page.evaluate('()=>!document.getElementById("opening").classList.contains("active")'), 'opening did not close'
    assert page.locator('#titleScreen.active').count() == 1, 'title not shown'
    assert page.locator('.title-ninjas img.tninja').count() == 3, 'hidden ninjas missing behind the lord'
    shot('02-title')

    # ---- how to play: the chant wording is gone in all 12 languages
    page.click('#btnHowto')
    page.wait_for_timeout(300)
    rules = page.eval_on_selector_all('#howtoModal .rules li', 'els=>els.map(e=>e.textContent)')
    assert len(rules) == 5 and all(len(r) > 8 for r in rules), f'rules not filled: {rules}'
    banned = ['だるま', 'Daruma', 'daruma', '不倒翁', '다루마', 'ดารุมะ']
    langs = page.eval_on_selector('#langSelect', 'el=>[...el.options].map(o=>o.value)')
    assert len(langs) == 12, f'language options {len(langs)}'
    for code in langs:
        page.evaluate('(c)=>TONO.setLang(c)', code)
        page.wait_for_timeout(60)
        text = ' '.join(page.eval_on_selector_all('#howtoModal .rules li', 'els=>els.map(e=>e.textContent)'))
        for b in banned:
            assert b not in text, f'{code} still mentions the chant ({b}): {text}'
        grab = page.evaluate('(c)=>I18N.t[c].grab', code)
        norm = lambda v: ''.join(ch for ch in v.lower() if ch.isalnum())
        assert norm(grab) in norm(text), f'{code}: how-to does not mention tapping treasures ({grab}): {text}'
    page.evaluate('()=>TONO.setLang("ja")')
    page.wait_for_timeout(100)
    shot('03-howto')
    page.click('#howtoModal .modal-close')

    # ---- settings: three text sizes, the old "特大" is the new standard
    page.click('#btnSettings')
    page.wait_for_timeout(250)
    sizes = {}
    for lvl in ('s', 'm', 'l'):
        page.click(f'#textSeg button[data-size="{lvl}"]')
        page.wait_for_timeout(80)
        sizes[lvl] = page.evaluate('()=>getComputedStyle(document.documentElement).fontSize')
    assert sizes == {'s': '19px', 'm': '22px', 'l': '26px'}, f'text sizes {sizes}'
    page.click('#textSeg button[data-size="l"]')
    page.wait_for_timeout(150)
    shot('04-settings-xxl')
    page.select_option('#langSelect', 'en')
    page.wait_for_timeout(150)
    assert 'Solo' in page.locator('#titleScreen .mode-btn').first.inner_text(), 'language dropdown did not switch'
    page.select_option('#langSelect', 'ja')
    page.wait_for_timeout(150)
    page.click('#settingsModal .modal-close')
    page.wait_for_timeout(200)
    assert page.evaluate('()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1'), 'title overflows at XL text'
    shot('05-title-xxl')
    page.click('#btnSettings')
    page.wait_for_timeout(150)
    page.click('#textSeg button[data-size="s"]')
    page.click('#settingsModal .modal-close')

    # ---- single player layout
    page.click('.mode-btn[data-mode="1"]')
    page.wait_for_timeout(2600)
    dock_check(page, 1, 'portrait 1P', solo=True)
    assert page.evaluate('()=>TONO.G.single') is True, 'single-device mode flag not set'
    assert page.locator('.score-chip.rival').count() == 3, 'rival score slots missing in solo'
    assert page.evaluate('()=>document.getElementById("soloPanel").offsetParent!==null'), 'big solo score hidden'
    shot('06-1p')

    # default trip is long: exit -> shelf must take at least ~2 s of holding
    trip = page.evaluate('()=>{const L=TONO.DATA.stages[0].layout.portrait;return (L.exitY-L.shelfY)/TONO.DATA.moveSpeed;}')
    assert trip >= 2.2, f'walk to the shelf is too short: {trip:.2f}s'
    print('one-way walk seconds', round(trip, 2))

    # ---- shelf: 10 treasures, points on screen, tap to grab
    freeze_lord(page)
    slots = page.eval_on_selector_all('.slot', 'els=>els.map(e=>({tid:e.dataset.tid,pts:e.querySelector(".slot__pts").textContent,vis:!!e.offsetParent}))')
    assert len(slots) == 10 and all(s['vis'] for s in slots), f'shelf slots {slots}'
    pts = page.evaluate('()=>Object.fromEntries(TONO.DATA.treasures.map(t=>[t.id,t.points]))')
    for s in slots:
        assert s['pts'] == str(pts[s['tid']]), f'point label wrong for {s["tid"]}: {s["pts"]}'
    assert 'shuriken' in pts and pts['shuriken'] == 400, 'golden shuriken missing'
    assert page.evaluate('()=>document.getElementById("grabGuide").classList.contains("on")') is False, 'guide shown before reaching the shelf'

    page.evaluate('()=>{TONO.DATA.moveSpeed=2.4;}')
    page.evaluate(HOLD, 0)
    page.wait_for_function('()=>TONO.G.players[0].p>=0.99', timeout=15000)
    page.evaluate(RELEASE, 0)
    page.wait_for_timeout(250)
    assert page.evaluate('()=>document.getElementById("grabGuide").classList.contains("on")'), 'grab guide missing at the shelf'
    shot('07-shelf')

    page.click('.slot[data-tid="shuriken"]')
    page.wait_for_timeout(250)
    assert page.evaluate('()=>TONO.G.players[0].carrying') == 'shuriken', 'tap did not grab the treasure'
    assert page.evaluate('()=>TONO.G.players[0].score') == 0, 'points banked before reaching the exit'
    shot('08-grabbed')

    page.evaluate(HOLD, 0)
    page.wait_for_function('()=>TONO.G.players[0].score>0', timeout=15000)
    page.evaluate(RELEASE, 0)
    assert page.evaluate('()=>TONO.G.players[0].score') == 400, 'shuriken points not banked'
    assert page.evaluate('()=>TONO.G.players[0].carrying') is None, 'treasure still carried after deposit'
    shot('09-scored')

    # ---- the lord wakes on his own, and catches anyone who is moving
    page.evaluate('()=>{TONO.G.players[0].p=0.6;TONO.G.players[0].stunnedUntil=0;}')
    page.evaluate(HOLD, 0)
    page.wait_for_timeout(150)
    page.evaluate('()=>TONO.wakeNow()')
    page.wait_for_timeout(400)
    assert page.evaluate('()=>TONO.G.players[0].caught') == 1, 'moving ninja was not caught when the lord woke'
    assert page.evaluate('()=>TONO.G.lord.phase') == 'awake', 'lord not awake'
    shot('10-caught')
    page.evaluate(RELEASE, 0)

    # frozen ninja survives the same wake-up
    page.wait_for_timeout(2000)
    page.evaluate('()=>{TONO.G.lord.phase="sleep";TONO.G.players[0].p=0.5;}')
    page.evaluate('()=>TONO.wakeNow()')
    page.wait_for_timeout(350)
    assert page.evaluate('()=>TONO.G.players[0].caught') == 1, 'a still ninja was caught'
    # tapping the shelf while he is awake gets you caught
    page.evaluate('()=>{TONO.G.players[0].p=1;}')
    page.evaluate('()=>TONO.wakeNow()')
    page.click('.slot[data-tid="koban"]')
    page.wait_for_timeout(300)
    assert page.evaluate('()=>TONO.G.players[0].caught') == 2, 'tapping while awake was not punished'
    assert page.evaluate('()=>TONO.G.players[0].dead') is True, 'second catch did not eliminate'
    shot('11-eliminated')

    # ---- result
    page.evaluate('()=>TONO.endMatch()')
    page.wait_for_timeout(1400)
    assert page.locator('#resultScreen.active').count() == 1, 'result screen missing'
    shot('12-result')
    page.click('#btnChangeMode')
    page.wait_for_timeout(300)

    # ---- 2P and 4P docks
    for mode in (2, 4):
        page.click(f'.mode-btn[data-mode="{mode}"]')
        page.wait_for_timeout(2700)
        dock_check(page, mode, f'portrait {mode}P')
        assert page.locator('.score-chip.rival').count() == 0, f'{mode}P should show real scores, not rival slots'
        shot(f'13-{mode}p')
        page.click('#btnQuit')
        page.wait_for_timeout(250)

    # ---- landscape window keeps the portrait frame and the bottom dock
    page.click('.mode-btn[data-mode="4"]')
    page.wait_for_timeout(2500)
    page.set_viewport_size({'width': 844, 'height': 390})
    page.wait_for_timeout(500)
    dock_check(page, 4, 'landscape 4P')
    shot('14-landscape-4p')
    page.set_viewport_size({'width': 390, 'height': 844})
    page.wait_for_timeout(400)

    # ---- extra-large text in a 4P match: nothing overflows, pads stay usable
    page.evaluate("()=>{localStorage.setItem('tono_settings_v1',JSON.stringify({lang:'ja',text:'l',bgm:false,se:false,voice:false,vibrate:false,reduceMotion:false}))}")
    page.reload()
    page.wait_for_timeout(900)
    page.click('#btnSkipOpening')
    page.wait_for_timeout(400)
    page.click('.mode-btn[data-mode="4"]')
    page.wait_for_timeout(2600)
    dock_check(page, 4, 'portrait 4P XL')
    over = page.evaluate("()=>({sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth})")
    assert over['sw'] <= over['cw'] + 1, f'horizontal overflow at XL text {over}'
    bar = page.evaluate("""()=>{const t=document.querySelector('.topbar');
      return {sw:t.scrollWidth, cw:t.clientWidth, h:t.getBoundingClientRect().height};}""")
    assert bar['sw'] <= bar['cw'] + 2, f'top bar overflows at XL text {bar}'
    shot('15-4p-xxl')

    # ---- audio: context runs after the gesture, clips decode through Web Audio
    audio = page.evaluate("""async()=>{
      const keys=['snore-a','yawn','wake','chase'];
      const out={};
      for(const k of keys){const b=await Audio.loadVoice(k); out[k]=b?Math.round(b.duration*100)/100:null;}
      return {state:Audio.state, clips:out, unlocked:Audio.unlocked};
    }""")
    print('audio', audio)
    assert audio['state'] == 'running', 'AudioContext not running after a gesture'
    assert all(v for v in audio['clips'].values()), f'voice clips failed to decode: {audio}'
    assert page.evaluate('()=>typeof Audio.kick==="function"'), 'audio kick missing'

    print('console warnings/errors:', logs[:6])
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
