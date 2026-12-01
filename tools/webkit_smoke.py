#!/usr/bin/env python3
"""Minimal WebKit smoke: does the page load, render and respond?"""
import functools, os, threading, time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PORT = 8203
os.environ.setdefault('__EGL_VENDOR_LIBRARY_FILENAMES', '/workspace/work/.webkit-sysroot/usr/share/glvnd/egl_vendor.d/50_mesa.json')
os.environ.setdefault('LIBGL_DRIVERS_PATH', '/workspace/work/.webkit-sysroot/usr/lib/x86_64-linux-gnu/dri')
os.environ.setdefault('LIBGL_ALWAYS_SOFTWARE', '1')
os.environ.setdefault('GALLIUM_DRIVER', 'llvmpipe')


class Q(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


threading.Thread(target=ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Q, directory=str(ROOT))).serve_forever, daemon=True).start()
time.sleep(0.3)
with sync_playwright() as pw:
    b = pw.webkit.launch()
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='ja-JP')
    page = ctx.new_page()
    page.on('pageerror', lambda e: print('PAGEERROR', str(e)[:200]))
    page.on('console', lambda m: print('CONSOLE', m.type, m.text[:160]))
    page.on('crash', lambda: print('CRASHED'))
    page.goto(f'http://127.0.0.1:{PORT}/index.html', wait_until='load')
    print('loaded', page.title())
    page.wait_for_timeout(1500)
    print('opening visible', page.is_visible('#opening'))
    page.screenshot(path=str(ROOT / 'tools/shots/webkit-smoke-01.png'))
    page.tap('#opening')
    page.wait_for_timeout(600)
    print('title active', page.evaluate("document.querySelector('#titleScreen').classList.contains('active')"))
    page.screenshot(path=str(ROOT / 'tools/shots/webkit-smoke-02.png'))
    page.evaluate("()=>{Audio.unlock=()=>Promise.resolve(false);Audio.say=()=>Promise.resolve(null);Audio.startBGM=()=>{};Audio.sfx.turn=()=>{};Audio.sfx.coin=()=>{};Audio.sfx.ui=()=>{};Audio.sfx.step=()=>{};}")
    page.tap('.mode-btn[data-mode="1"]')
    page.wait_for_timeout(4000)
    print('phase', page.evaluate('TONO.G.phase'))
    page.screenshot(path=str(ROOT / 'tools/shots/webkit-smoke-03.png'))
    b.close()
    print('done')
