#!/usr/bin/env python3
"""WebKit / Chromium checks for TONO PANIC!!.
Run from the project root: python3 tools/test_web.py [webkit|chromium|both]
Serves the project on 127.0.0.1:8199 and drives the real page."""
import sys, os, json, threading, functools, time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SHOTS = ROOT / 'tools' / 'shots'
SHOTS.mkdir(parents=True, exist_ok=True)
PORT = 8199


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    handler = functools.partial(Quiet, directory=str(ROOT))
    httpd = ThreadingHTTPServer(('127.0.0.1', PORT), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


HOLD = """(i)=>{const b=document.querySelectorAll('.pbtn')[i];
 b.dispatchEvent(new PointerEvent('pointerdown',{pointerId:10+i,pointerType:'touch',bubbles:true,cancelable:true,isPrimary:i===0}));}"""
RELEASE = """(i)=>{const b=document.querySelectorAll('.pbtn')[i];
 b.dispatchEvent(new PointerEvent('pointerup',{pointerId:10+i,pointerType:'touch',bubbles:true,cancelable:true}));}"""


SHOT_WEBKIT = os.environ.get('WK_SHOTS', '0') == '1'


def dock_check(page, expect, label):
    """Portrait frame + bottom dock layout: every pad sits in the dock, none overlap."""
    m = page.evaluate("""()=>{
      const app=document.getElementById('app').getBoundingClientRect();
      const dock=document.getElementById('controls').getBoundingClientRect();
      const btns=[...document.querySelectorAll('.pbtn')].filter(b=>b.offsetParent).map(b=>{
        const r=b.getBoundingClientRect();
        return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom};});
      return {app:{x:app.x,y:app.y,w:app.width,h:app.height},
              dock:{x:dock.x,y:dock.y,w:dock.width,h:dock.height,bottom:dock.bottom},
              btns, vw:innerWidth, vh:innerHeight};
    }""")
    app, dock, btns, vw, vh = m['app'], m['dock'], m['btns'], m['vw'], m['vh']
    ratio = app['w'] / app['h']
    assert 0.42 <= ratio <= 0.61, f'{label}: app is not a portrait frame {app} ratio={ratio:.3f}'
    assert app['x'] >= -1 and app['x'] + app['w'] <= vw + 1, f'{label}: frame outside viewport {app} vw={vw}'
    assert app['y'] >= -1 and app['y'] + app['h'] <= vh + 1, f'{label}: frame taller than viewport {app} vh={vh}'
    assert len(btns) == expect, f'{label}: {len(btns)} pads visible, expected {expect}'
    assert dock['bottom'] <= vh + 1, f'{label}: dock overflows the screen {dock} vh={vh}'
    assert dock['y'] >= vh * 0.5, f'{label}: dock is not in the lower half {dock} vh={vh}'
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
    print(label, 'frame', {k: round(v) for k, v in app.items()},
          'dock', {k: round(v) for k, v in dock.items()})


def run(browser_name, pw):
    errors, logs = [], []
    if browser_name == 'webkit':
        browser = pw.webkit.launch()
    else:
        browser = pw.chromium.launch(args=['--no-sandbox'])
    # the WPE WebKit build renders through llvmpipe here and crashes at 2x; 1x is used for it
    dsf = 2 if browser_name == 'chromium' else 1
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=dsf,
                              is_mobile=True, has_touch=True, locale='ja-JP')
    page = ctx.new_page()
    if browser_name == 'webkit':
        # the sandbox WPE build has no audio device: a running BGM scheduler piles up
        # oscillators and eventually kills the renderer, so music/SE are off here
        page.add_init_script("try{localStorage.setItem('tono_settings_v1',JSON.stringify({lang:'ja',text:'m',bgm:false,se:false,voice:false,vibrate:false,reduceMotion:false}))}catch(e){}")
    page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
    page.on('console', lambda m: logs.append(f'{m.type}: {m.text}') if m.type in ('error', 'warning') else None)
    def shot(name):
        # the software-rendered WPE build dies after many full-page captures, so the
        # WebKit pass takes its screenshots in the short separate run
        if browser_name == 'webkit' and not SHOT_WEBKIT:
            return
        page.screenshot(path=str(SHOTS / f'{browser_name}-{name}.png'))

    page.goto(f'http://127.0.0.1:{PORT}/index.html', wait_until='load')
    page.wait_for_timeout(1200)
    shot('01-opening')

    # title
    page.click('#opening')
    page.wait_for_timeout(500)
    shot('02-title')
    assert page.locator('#titleScreen.active').count() == 1, 'title not shown'

    # how to / settings / pro
    page.click('#btnHowto')
    page.wait_for_timeout(300)
    shot('03-howto')
    page.click('#howtoModal .modal-close')
    page.click('#btnSettings')
    page.wait_for_timeout(300)
    shot('04-settings')
    langs = page.eval_on_selector('#langSelect', 'el=>el.options.length')
    assert langs == 12, f'language options {langs}'
    page.select_option('#langSelect', 'en')
    page.wait_for_timeout(200)
    assert page.locator('#titleScreen .mode-btn').first.inner_text().strip().endswith('Solo'), 'i18n switch failed'
    page.select_option('#langSelect', 'ja')
    page.click('#settingsModal .modal-close')
    page.click('#btnPro')
    page.wait_for_timeout(200)
    shot('05-pro')
    page.click('#proModal .modal-close')

    # 2P match
    page.click('.mode-btn[data-mode="2"]')
    page.wait_for_timeout(300)
    shot('06-countdown')
    page.wait_for_timeout(2600)
    assert page.evaluate('TONO.G.phase') in ('chant', 'resume'), 'match did not start: ' + str(page.evaluate('TONO.G.phase'))
    shot('07-game')
    dock_check(page, 2, 'portrait 2P')

    # hold both pads at once (multi-touch) and confirm both ninjas move
    page.evaluate(HOLD, 0)
    page.evaluate(HOLD, 1)
    page.wait_for_timeout(700)
    st = page.evaluate('()=>TONO.G.players.map(p=>({held:p.held,p:p.p}))')
    assert all(s['held'] for s in st), f'not both held {st}'
    assert all(s['p'] > 0.005 for s in st), f'ninjas did not move {st}'
    shot('08-moving')
    page.evaluate(RELEASE, 0)
    page.evaluate(RELEASE, 1)

    # pause the lord, walk player 1 to the treasure, then check pickup + auto return
    # (a faster walk keeps the check short on the software-rendered WebKit run)
    page.evaluate('()=>{TONO.G.phase="chant";TONO.G.lord.nextAt=performance.now()+1e9;TONO.DATA.moveSpeed=1.2;}')
    page.evaluate(HOLD, 0)
    page.wait_for_function('()=>TONO.G.players[0].carrying', timeout=8000)
    page.wait_for_timeout(400)
    shot('09-carrying')
    p_before = page.evaluate('()=>TONO.G.players[0].p')
    page.wait_for_timeout(600)
    p_after = page.evaluate('()=>TONO.G.players[0].p')
    score_now = page.evaluate('()=>TONO.G.players[0].score')
    assert p_after < p_before or score_now > 0, f'carrying ninja did not turn back ({p_before} -> {p_after})'

    # keep holding until the ninja is back at the exit and the points are banked
    page.wait_for_function('()=>TONO.G.players[0].score>0', timeout=10000)
    assert page.evaluate('()=>TONO.G.players[0].carrying') is None, 'treasure should be deposited'
    page.evaluate(RELEASE, 0)
    page.evaluate('()=>{TONO.DATA.moveSpeed=0.32;}')
    shot('10-scored')

    # lord turn: hold, then release inside the grace window -> safe
    page.evaluate('()=>{TONO.G.phase="chant";TONO.G.lord.nextAt=performance.now()+1e9;}')
    page.evaluate(HOLD, 0)
    page.wait_for_timeout(300)
    page.evaluate('()=>TONO.beginTurn()')
    page.wait_for_timeout(230)
    page.evaluate(RELEASE, 0)
    page.wait_for_timeout(700)
    caught = page.evaluate('()=>TONO.G.players[0].caught')
    assert caught == 0, 'safe release was counted as caught'
    shot('11-turning')
    page.wait_for_timeout(600)
    shot('12-safe')

    # lord turn again: keep holding -> caught, treasure confiscated
    page.wait_for_timeout(2200)
    page.evaluate('()=>{TONO.G.phase="chant";TONO.G.lord.nextAt=performance.now()+1e9;}')
    page.evaluate(HOLD, 0)
    page.evaluate('()=>TONO.beginTurn()')
    page.wait_for_timeout(1000)
    caught = page.evaluate('()=>TONO.G.players[0].caught')
    assert caught == 1, f'holding through the turn was not caught ({caught})'
    shot('13-caught')
    page.evaluate(RELEASE, 0)

    # second catch -> elimination
    page.wait_for_timeout(2400)
    page.evaluate('()=>{TONO.G.phase="chant";TONO.G.lord.nextAt=performance.now()+1e9;}')
    page.evaluate(HOLD, 0)
    page.evaluate('()=>TONO.beginTurn()')
    page.wait_for_timeout(1000)
    dead = page.evaluate('()=>TONO.G.players[0].dead')
    assert dead, 'second catch did not eliminate'
    page.evaluate(RELEASE, 0)
    shot('14-eliminated')

    # finish -> result screen
    page.evaluate('()=>TONO.endMatch(true)')
    page.wait_for_timeout(1400)
    shot('15-result')
    assert page.locator('#resultScreen.active').count() == 1, 'result screen missing'

    # overflow / layout checks, portrait
    over = page.evaluate("""()=>{const d=document.documentElement;return {sw:d.scrollWidth, cw:d.clientWidth, sh:d.scrollHeight, ch:d.clientHeight}}""")
    assert over['sw'] <= over['cw'] + 1, f'horizontal overflow {over}'

    # ---- portrait frame checks with 4 players (bottom dock, 2x2)
    page.click('#btnChangeMode')
    page.wait_for_timeout(300)
    page.click('.mode-btn[data-mode="4"]')
    page.wait_for_timeout(3000)
    shot('16-portrait-4p')
    dock_check(page, 4, 'portrait 4P')

    # all four pads held at once
    for i in range(4):
        page.evaluate(HOLD, i)
    page.wait_for_timeout(500)
    st4 = page.evaluate('()=>TONO.G.players.map(p=>({held:p.held,p:p.p}))')
    assert all(s['held'] for s in st4), f'4P multi-touch failed {st4}'
    assert all(s['p'] > 0.003 for s in st4), f'4P players did not move {st4}'
    shot('17-portrait-4p-moving')
    for i in range(4):
        page.evaluate(RELEASE, i)

    # the same game in a landscape window keeps the portrait frame and the bottom dock
    page.set_viewport_size({'width': 844, 'height': 390})
    page.wait_for_timeout(500)
    shot('18-landscape-4p')
    dock_check(page, 4, 'landscape 4P')
    over2 = page.evaluate("()=>{const d=document.documentElement;return {sw:d.scrollWidth,cw:d.clientWidth}}")
    assert over2['sw'] <= over2['cw'] + 1, f'landscape horizontal overflow {over2}'
    page.set_viewport_size({'width': 390, 'height': 844})
    page.wait_for_timeout(400)

    # 1P and 3P keep every pad in the bottom dock as well
    for mode in (1, 3):
        page.click('#btnQuit')
        page.wait_for_timeout(300)
        page.click(f'.mode-btn[data-mode="{mode}"]')
        page.wait_for_timeout(3000)
        dock_check(page, mode, f'portrait {mode}P')
        shot(f'19-portrait-{mode}p')
    page.click('#btnQuit')
    page.wait_for_timeout(300)
    # audio decoding (WebKit can decode the bundled MP3s after a gesture)
    audio = page.evaluate("""async()=>{
      const keys=['start','turn','caught','escaped','syl-da'];
      const out={};
      for(const k of keys){const b=await Audio.loadVoice(k); out[k]=b?Math.round(b.duration*100)/100:null;}
      return {state:Audio.state, clips:out};
    }""")
    print(browser_name, 'audio', audio)
    assert audio['state'] == 'running', 'AudioContext not running after gesture'
    assert all(v for v in audio['clips'].values()), f'voice clips failed to decode: {audio}'

    # settings persistence + text size
    page.evaluate("()=>{localStorage.setItem('tono_settings_v1',JSON.stringify({lang:'ja',text:'l',bgm:false,se:true,voice:true,vibrate:false,reduceMotion:true}))}")
    page.reload()
    page.wait_for_timeout(800)
    big = page.evaluate("()=>getComputedStyle(document.documentElement).fontSize")
    print(browser_name, 'large text root font-size', big)

    print(browser_name, 'console warnings/errors:', logs[:8])
    print(browser_name, 'page errors:', errors)
    assert not errors, f'page errors: {errors}'
    ctx.close()
    browser.close()
    return True


def main():
    # sandbox setup: Playwright's WebKit bundle needs the GTK/GStreamer stack that this
    # image lacks, so it is supplied from the private sysroot built by
    # tools/fetch_webkit_deps.py, with Mesa software GL for the WPE window.
    os.environ.setdefault('__EGL_VENDOR_LIBRARY_FILENAMES', '/workspace/work/.webkit-sysroot/usr/share/glvnd/egl_vendor.d/50_mesa.json')
    os.environ.setdefault('LIBGL_DRIVERS_PATH', '/workspace/work/.webkit-sysroot/usr/lib/x86_64-linux-gnu/dri')
    os.environ.setdefault('LIBGL_ALWAYS_SOFTWARE', '1')
    os.environ.setdefault('GALLIUM_DRIVER', 'llvmpipe')
    os.environ.setdefault('GST_PLUGIN_SYSTEM_PATH', '/workspace/work/.webkit-sysroot/usr/lib/x86_64-linux-gnu/gstreamer-1.0')
    os.environ.setdefault('GST_REGISTRY', '/workspace/work/.webkit-cache/gst-registry.bin')
    os.environ.setdefault('LD_LIBRARY_PATH', '/workspace/.runtime/libs')
    which = sys.argv[1] if len(sys.argv) > 1 else 'both'
    serve()
    time.sleep(0.4)
    with sync_playwright() as pw:
        if which in ('webkit', 'both'):
            run('webkit', pw)
        if which in ('chromium', 'both'):
            run('chromium', pw)
    print('ALL CHECKS PASSED')


if __name__ == '__main__':
    main()
