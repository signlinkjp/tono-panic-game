#!/usr/bin/env python3
"""Scratch diagnostic for the lord-turn timing."""
import functools, threading, time, json
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PORT = 8201


class Q(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


threading.Thread(target=ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Q, directory=str(ROOT))).serve_forever, daemon=True).start()
time.sleep(0.3)

HOLD = """(i)=>{const b=document.querySelectorAll('.pbtn')[i];b.dispatchEvent(new PointerEvent('pointerdown',{pointerId:10+i,pointerType:'touch',bubbles:true,cancelable:true,isPrimary:i===0}));}"""
REL = """(i)=>{const b=document.querySelectorAll('.pbtn')[i];b.dispatchEvent(new PointerEvent('pointerup',{pointerId:10+i,pointerType:'touch',bubbles:true,cancelable:true}));}"""

with sync_playwright() as pw:
    b = pw.chromium.launch(args=['--no-sandbox'])
    page = b.new_page(viewport={'width': 390, 'height': 844})
    page.on('console', lambda m: print('CONSOLE', m.type, m.text))
    page.on('pageerror', lambda e: print('PAGEERROR', e))
    page.goto(f'http://127.0.0.1:{PORT}/index.html')
    page.wait_for_timeout(600)
    page.click('#opening')
    page.click('.mode-btn[data-mode="1"]')
    page.wait_for_timeout(3400)
    print('phase', page.evaluate('TONO.G.phase'), 'caught', page.evaluate('TONO.G.players[0].caught'))
    page.evaluate('()=>{TONO.G.phase="chant";TONO.G.lord.nextAt=performance.now()+1e9;}')
    page.evaluate(HOLD, 0)
    print('held', page.evaluate('()=>TONO.G.players[0].held'))
    page.evaluate('()=>TONO.beginTurn()')
    for i in range(9):
        page.wait_for_timeout(100)
        print(i * 100, page.evaluate('()=>[TONO.G.phase, TONO.G.players[0].held, TONO.G.players[0].caught, TONO.G.players[0].hidden, Math.round(TONO.G.graceAt-performance.now()), TONO.G.graceResolved]'))
    page.evaluate(REL, 0)
    print('released')
    for i in range(8):
        page.wait_for_timeout(100)
        print('r', i * 100, page.evaluate('()=>[TONO.G.phase, TONO.G.players[0].held, TONO.G.players[0].caught, TONO.G.players[0].hidden]'))
    b.close()
