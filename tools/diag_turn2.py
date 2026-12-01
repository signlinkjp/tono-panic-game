#!/usr/bin/env python3
"""Scratch diagnostic 2: second turn after a safe release."""
import functools, threading, time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PORT = 8202


class Q(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


threading.Thread(target=ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Q, directory=str(ROOT))).serve_forever, daemon=True).start()
time.sleep(0.3)
HOLD = """(i)=>{const b=document.querySelectorAll('.pbtn')[i];b.dispatchEvent(new PointerEvent('pointerdown',{pointerId:10+i,pointerType:'touch',bubbles:true,cancelable:true,isPrimary:i===0}));}"""
REL = """(i)=>{const b=document.querySelectorAll('.pbtn')[i];b.dispatchEvent(new PointerEvent('pointerup',{pointerId:10+i,pointerType:'touch',bubbles:true,cancelable:true}));}"""
ST = '()=>[TONO.G.phase, TONO.G.players[0].held, TONO.G.players[0].caught, TONO.G.players[0].hidden, TONO.G.graceResolved, Math.round(TONO.G.graceAt-performance.now())]'

with sync_playwright() as pw:
    b = pw.chromium.launch(args=['--no-sandbox'])
    page = b.new_page(viewport={'width': 390, 'height': 844})
    page.on('pageerror', lambda e: print('PAGEERROR', e))
    page.goto(f'http://127.0.0.1:{PORT}/index.html')
    page.wait_for_timeout(600)
    page.click('#opening')
    page.click('.mode-btn[data-mode="1"]')
    page.wait_for_timeout(3400)
    page.evaluate('()=>{TONO.G.phase="chant";TONO.G.lord.nextAt=performance.now()+1e9;}')
    page.evaluate(HOLD, 0)
    page.wait_for_timeout(300)
    page.evaluate('()=>TONO.beginTurn()')
    page.wait_for_timeout(230)
    page.evaluate(REL, 0)
    page.wait_for_timeout(900)
    print('after safe turn', page.evaluate(ST))
    page.wait_for_timeout(2200)
    print('before 2nd', page.evaluate(ST))
    page.evaluate('()=>{TONO.G.phase="chant";TONO.G.lord.nextAt=performance.now()+1e9;TONO.G.graceResolved=false;}')
    page.evaluate(HOLD, 0)
    print('held?', page.evaluate('()=>[TONO.G.players[0].held, TONO.G.players[0].heldAt, performance.now(), TONO.G.phase]'))
    page.evaluate('()=>TONO.beginTurn()')
    for i in range(10):
        page.wait_for_timeout(100)
        print(i * 100, page.evaluate(ST))
    b.close()
