#!/usr/bin/env python3
"""v0.2.0 artwork: night bedchamber background, sleeping / waking lord sheet, shuriken."""
import subprocess, sys, concurrent.futures as cf
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'assets' / 'sheets'
OUT.mkdir(parents=True, exist_ok=True)

BG_NIGHT = (
    "Vertical portrait background illustration of a luxurious Edo-period Japanese castle bedchamber at night, "
    "glossy 3D anime game art, high camera angle looking down the room from the entrance: "
    "the bottom foreground is empty tatami mat floor with visible mat borders and a dark wooden threshold; "
    "the middle of the room has a big open space of tatami mats, completely empty; "
    "across the whole upper back wall stands a huge ornate dark wooden treasure shelf with gold leaf ornaments and "
    "empty display platforms, warmly lit; two paper lanterns hang at the left and right; "
    "a round moonlit window with pine branch silhouettes in the upper left wall, deep midnight indigo and teal palette "
    "with warm gold lantern light, faint dust in the moonbeams, no people, no characters, no text, no watermark, "
    "spacious clean empty floor"
)

LORD_SLEEP = (
    "three copies of the same cute chibi Japanese daimyo lord, 2.5 head proportions, glossy 3D anime figurine style, "
    "high topknot chonmage hair, huge bushy eyebrows, purple kimono with gold patterns and a gold sash, "
    "each one lying in the same thick indigo futon with a small lacquered wooden pillow, each cell one centered "
    "full body pose with wide white margins on a pure white background: "
    "(1) fast asleep on his back in the futon, eyes closed, mouth slightly open, hands folded on the quilt; "
    "(2) half sitting up in the futon rubbing one eye with a fist, eyes half open, quilt around his waist, sleepy; "
    "(3) fully awake and furious, kneeling upright in the futon with eyes wide, eyebrows raised, mouth open in a shout, "
    "one arm pointing forward"
)

SHURIKEN = (
    "A single cute glossy 3D anime game item icon of a golden four-pointed ninja shuriken throwing star, "
    "shiny polished gold with a dark center hole, centered on a pure white background with wide margins, "
    "bright Japanese Edo treasure style, no text, no shadow"
)

JOBS = [
    ('bg-night-tall.png', BG_NIGHT),
    ('lord-sleep.png', LORD_SLEEP),
    ('shuriken.png', SHURIKEN),
]

def run(job):
    name, p = job
    dest = OUT / name
    r = subprocess.run(['images', p, '--out', str(dest)], capture_output=True, text=True, timeout=300)
    return name, r.returncode, dest.exists(), (r.stdout + r.stderr)[-300:]

sel = [j for j in JOBS if not sys.argv[1:] or j[0] in sys.argv[1:]]
with cf.ThreadPoolExecutor(max_workers=3) as ex:
    for name, code, ok, msg in ex.map(run, sel):
        print(name, code, ok, msg if not ok else '', flush=True)
