#!/usr/bin/env python3
"""No-stub WebKit run of the real page."""
import functools, os, threading, time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parents[1]
os.environ.setdefault('__EGL_VENDOR_LIBRARY_FILENAMES', '/workspace/work/.webkit-sysroot/usr/share/glvnd/egl_vendor.d/50_mesa.json')
os.environ.setdefault('LIBGL_DRIVERS_PATH', '/workspace/work/.webkit-sysroot/usr/lib/x86_64-linux-gnu/dri')
os.environ.setdefault('LIBGL_ALWAYS_SOFTWARE', '1')
os.environ.setdefault('GST_PLUGIN_SYSTEM_PATH', '/workspace/work/.webkit-sysroot/usr/lib/x86_64-linux-gnu/gstreamer-1.0')
os.environ.setdefault('GST_REGISTRY', '/workspace/work/.webkit-cache/gst-registry.bin')
class Q(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
threading.Thread(target=ThreadingHTTPServer(('127.0.0.1', 8207), functools.partial(Q, directory=str(ROOT))).serve_forever, daemon=True).start()
time.sleep(0.3)
with sync_playwright() as pw:
    b = pw.webkit.launch()
    p = b.new_page(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
    p.on('crash', lambda: print('CRASH'))
    p.on('pageerror', lambda e: print('PAGEERROR', str(e)[:160]))
    p.goto('http://127.0.0.1:8207/index.html'); p.wait_for_timeout(900)
    p.tap('#opening'); p.wait_for_timeout(400)
    p.tap('.mode-btn[data-mode="2"]')
    for i in range(8):
        p.wait_for_timeout(800); print('t', i, p.evaluate('TONO.G.phase'))
    p.screenshot(path=str(ROOT / 'tools/shots/wk-full.png'))
    print('done')
    b.close()
