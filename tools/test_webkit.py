#!/usr/bin/env python3
"""WebKit (Safari engine) checks for TONO PANIC!!, split into short sessions.

The sandbox runs Playwright's WPE WebKit on llvmpipe with no audio device; a single long
session eventually kills the renderer, so each block gets a fresh page. Everything here is
the real page: no fixtures, no stubs except turning music/SE off (no sound card).
"""
import functools, os, sys, threading, time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SHOTS = ROOT / 'tools' / 'shots'
PORT = 8213
HOLD = """(i)=>{const b=document.querySelectorAll('.pbtn')[i];
 b.dispatchEvent(new PointerEvent('pointerdown',{pointerId:10+i,pointerType:'touch',bubbles:true,cancelable:true,isPrimary:i===0}));}"""
REL = """(i)=>{const b=document.querySelectorAll('.pbtn')[i];
 b.dispatchEvent(new PointerEvent('pointerup',{pointerId:10+i,pointerType:'touch',bubbles:true,cancelable:true}));}"""
def quiet(reduce=False):
    return ("try{localStorage.setItem('tono_settings_v1',JSON.stringify({lang:'ja',text:'m',bgm:false,"
            "se:false,voice:false,vibrate:false,reduceMotion:%s}))}catch(e){}" % ('true' if reduce else 'false'))


class Q(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def enter(page):
    """Leave the opening card the same way a finger would, without Playwright's visibility gate."""
    page.evaluate("()=>{const o=document.getElementById('opening');o.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,isPrimary:true,pointerType:'touch'}));}")
    page.wait_for_timeout(250)


def session(browser, work, viewport=(390, 844), shots=None, reduce=False):
    if browser is None:
        raise RuntimeError('browser required')
    ctx = browser.new_context(viewport={'width': viewport[0], 'height': viewport[1]},
                              is_mobile=True, has_touch=True, locale='ja-JP')
    page = ctx.new_page()
    page.add_init_script(quiet(reduce))
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)[:200]))
    page.goto(f'http://127.0.0.1:{PORT}/index.html', wait_until='load')
    page.wait_for_timeout(700)
    try:
        work(page, shots)
    finally:
        ctx.close()
    return errors


def main():
    for k, v in {
        '__EGL_VENDOR_LIBRARY_FILENAMES': '/workspace/work/.webkit-sysroot/usr/share/glvnd/egl_vendor.d/50_mesa.json',
        'LIBGL_DRIVERS_PATH': '/workspace/work/.webkit-sysroot/usr/lib/x86_64-linux-gnu/dri',
        'LIBGL_ALWAYS_SOFTWARE': '1',
        'GST_PLUGIN_SYSTEM_PATH': '/workspace/work/.webkit-sysroot/usr/lib/x86_64-linux-gnu/gstreamer-1.0',
        'GST_REGISTRY': '/workspace/work/.webkit-cache/gst-registry.bin',
    }.items():
        os.environ.setdefault(k, v)
    threading.Thread(target=ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Q, directory=str(ROOT))).serve_forever, daemon=True).start()
    time.sleep(0.3)
    report = {}
    with sync_playwright() as pw:
        browser = pw.webkit.launch()
        print('WebKit', browser.version, flush=True)
        # each block gets its own browser process: the emulated GL stack in this sandbox
        # leaks across long sessions

        def s1(page, shots):
            page.screenshot(path=str(SHOTS / 'webkit-01-opening.png'))
            enter(page)
            page.wait_for_timeout(400)
            page.screenshot(path=str(SHOTS / 'webkit-02-title.png'))
            assert page.locator('#titleScreen.active').count() == 1
            page.tap('#btnHowto')
            page.wait_for_timeout(250)
            page.screenshot(path=str(SHOTS / 'webkit-03-howto.png'))
            page.tap('#howtoModal .modal-close')
            page.tap('#btnSettings')
            page.wait_for_timeout(250)
            n = page.eval_on_selector('#langSelect', 'el=>el.options.length')
            assert n == 12, n
            page.select_option('#langSelect', 'en')
            page.wait_for_timeout(250)
            assert page.inner_text('#titleScreen .mode-btn').strip().endswith('Solo')
            page.screenshot(path=str(SHOTS / 'webkit-04-settings-en.png'))
            page.select_option('#langSelect', 'ja')
            page.tap('#settingsModal .modal-close')
            # nothing is selectable / no context menu on the pads
            props = page.evaluate("""()=>{const b=document.querySelector('.pbtn');const s=getComputedStyle(b);
              return [s.touchAction, s.userSelect, getComputedStyle(document.body).userSelect]}""")
            assert props[0] == 'none' and props[1] == 'none', props
            report['i18n+settings'] = 'ok'
        b2 = pw.webkit.launch()
        errs = session(b2, s1, shots=True)
        b2.close()
        assert not errs, errs

        def s2(page, shots):
            enter(page)
            page.wait_for_timeout(300)
            page.tap('.mode-btn[data-mode="2"]')
            page.wait_for_timeout(3200)
            assert page.evaluate('TONO.G.phase') in ('chant', 'resume'), page.evaluate('TONO.G.phase')
            page.screenshot(path=str(SHOTS / 'webkit-05-game-2p.png'))
            page.evaluate(HOLD, 0)
            page.evaluate(HOLD, 1)
            page.wait_for_timeout(900)
            st = page.evaluate('()=>TONO.G.players.map(p=>({held:p.held,p:p.p}))')
            assert all(s['held'] and s['p'] > 0.01 for s in st), st
            page.evaluate(REL, 0)
            page.wait_for_timeout(200)
            stopped = page.evaluate('()=>TONO.G.players[0].p')
            page.wait_for_timeout(400)
            assert abs(page.evaluate('()=>TONO.G.players[0].p') - stopped) < 0.01, 'release did not stop'
            page.evaluate(REL, 1)
            report['multitouch'] = f'two pads held together, both moved to {[round(s["p"],2) for s in st]}'
        b2 = pw.webkit.launch()
        errs = session(b2, s2, shots=True)
        b2.close()
        assert not errs, errs

        def s3(page, shots):
            enter(page)
            page.wait_for_timeout(300)
            page.tap('.mode-btn[data-mode="1"]')
            page.wait_for_timeout(3200)
            page.evaluate('()=>{TONO.G.phase="chant";TONO.G.lord.nextAt=performance.now()+1e9;TONO.DATA.moveSpeed=1.2;}')
            page.evaluate(HOLD, 0)
            page.wait_for_function('()=>TONO.G.players[0].carrying', timeout=9000)
            page.screenshot(path=str(SHOTS / 'webkit-06-carrying.png'))
            page.wait_for_function('()=>TONO.G.players[0].score>0', timeout=9000)
            assert page.evaluate('()=>TONO.G.players[0].carrying') is None
            page.evaluate(REL, 0)
            report['pickup+deposit'] = 'ok'
        b2 = pw.webkit.launch()
        errs = session(b2, s3, shots=True)
        b2.close()
        assert not errs, errs

        def s4(page, shots):
            enter(page)
            page.wait_for_timeout(300)
            page.tap('.mode-btn[data-mode="1"]')
            page.wait_for_timeout(3200)
            page.evaluate('()=>{TONO.G.phase="chant";TONO.G.lord.nextAt=performance.now()+1e9;}')
            page.evaluate(HOLD, 0)
            page.wait_for_timeout(300)
            page.evaluate('()=>TONO.beginTurn()')
            page.wait_for_timeout(240)
            page.evaluate(REL, 0)
            page.wait_for_timeout(700)
            assert page.evaluate('()=>TONO.G.players[0].caught') == 0, 'safe release counted as caught'
            report['turn / safe release'] = 'ok'
        b2 = pw.webkit.launch()
        errs = session(b2, s4, shots=False, reduce=True)
        b2.close()
        assert not errs, errs

        def s4b(page, shots):
            enter(page)
            page.wait_for_timeout(300)
            page.tap('.mode-btn[data-mode="1"]')
            page.wait_for_timeout(3200)
            page.evaluate('()=>{TONO.G.phase="chant";TONO.G.lord.nextAt=performance.now()+1e9;}')
            page.evaluate(HOLD, 0)
            page.wait_for_timeout(200)
            page.evaluate('()=>TONO.beginTurn()')
            page.wait_for_timeout(900)
            assert page.evaluate('()=>TONO.G.players[0].caught') == 1, 'not caught while holding through the turn'
            page.evaluate(REL, 0)
            report['turn / caught while moving'] = 'ok'
        b2 = pw.webkit.launch()
        errs = session(b2, s4b, shots=False, reduce=True)
        b2.close()
        assert not errs, errs

        def s5(page, shots):
            enter(page)
            page.wait_for_timeout(300)
            page.tap('.mode-btn[data-mode="4"]')
            page.set_viewport_size({'width': 844, 'height': 390})
            page.wait_for_timeout(3200)
            page.screenshot(path=str(SHOTS / 'webkit-09-landscape-4p.png'))
            box = page.evaluate("""()=>{const r=[...document.querySelectorAll('.pbtn')].filter(b=>b.offsetParent).map(b=>b.getBoundingClientRect());
              return {n:r.length,overflow:r.some(b=>b.left<0||b.right>innerWidth||b.height<40),sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth}}""")
            assert box['n'] == 4 and not box['overflow'] and box['sw'] <= box['cw'] + 1, box
            for i in range(4):
                page.evaluate(HOLD, i)
            page.wait_for_timeout(800)
            st = page.evaluate('()=>TONO.G.players.map(p=>p.held)')
            assert all(st), st
            for i in range(4):
                page.evaluate(REL, i)
            report['landscape 4P multitouch'] = 'ok'
        b3 = pw.webkit.launch()
        errs = session(b3, s5, viewport=(844, 390), shots=True)
        b3.close()
        assert not errs, errs

        def s6(page, shots):
            enter(page)
            page.wait_for_timeout(300)
            page.tap('.mode-btn[data-mode="2"]')
            page.wait_for_timeout(2000)
            page.evaluate('()=>TONO.endMatch(true)')
            page.wait_for_timeout(1400)
            page.screenshot(path=str(SHOTS / 'webkit-10-result.png'))
            assert page.locator('#resultScreen.active').count() == 1
            audio = page.evaluate("""async()=>{const keys=['start','turn','caught','escaped','syl-da'];const out={};
              for(const k of keys){const b=await Audio.loadVoice(k);out[k]=b?Math.round(b.duration*100)/100:null;}
              return {ctx:Audio.state, clips:out, sampleRate:0};}""")
            assert audio['ctx'] == 'running', audio
            assert all(audio['clips'].values()), audio
            report['audio decode'] = audio['clips']
        b2 = pw.webkit.launch()
        errs = session(b2, s6, shots=True)
        b2.close()
        assert not errs, errs
        browser.close()
    for k, v in report.items():
        print(f'{k}: {v}')
    print('WEBKIT CHECKS PASSED')


if __name__ == '__main__':
    main()
