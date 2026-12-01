#!/usr/bin/env python3
"""Generate the lord sheets, treasure sheet, stage backgrounds and app icon."""
import subprocess, sys, concurrent.futures as cf
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'assets' / 'sheets'
OUT.mkdir(parents=True, exist_ok=True)

LORD_A = ("six copies of the same cute chibi Japanese daimyo lord, 2.5 head proportion, glossy 3D anime figurine style, "
          "high topknot chonmage hair, huge bushy eyebrows, purple kimono with gold patterns and a gold sash, "
          "each cell one centered full-body pose with wide white margins: "
          "(1) standing with his back to the viewer, hands clasped behind his back, facing away, "
          "(2) back view with head turned halfway over his shoulder, glaring sideways, "
          "(3) front view fully turned around, pointing forward with an angry shout, "
          "(4) front view startled, jumping with both hands up, eyes wide, "
          "(5) front view angry with fists clenched and eyebrows lowered, "
          "(6) front view furious, face red with comic steam puffs from his ears")

LORD_B = ("six copies of the same cute chibi Japanese daimyo lord, 2.5 head proportion, glossy 3D anime figurine style, "
          "high topknot chonmage hair, huge bushy eyebrows, purple kimono with gold patterns and a gold sash, "
          "each cell one centered full-body pose with wide white margins: "
          "(1) laughing heartily with head thrown back, one hand on his belly, "
          "(2) scanning the room with one hand shading his eyes, leaning forward, "
          "(3) suspicious squint, leaning forward and peering closely, "
          "(4) clapping his hands happily, "
          "(5) defeated slump, shoulders down, comic gloom, "
          "(6) proud pose holding a golden folding fan open")

TREASURES = ("A 3 by 3 grid of nine separate cute glossy 3D anime game item icons, each centered in its own cell with wide white margins, "
             "bright Japanese Edo treasure style, consistent lighting and scale: "
             "(1) a koban gold oval coin, (2) a plate of three dango dumplings on a skewer, (3) a rolled secret scroll tied with a red cord, "
             "(4) an ornate porcelain vase, (5) a green jade magatama comma shaped pendant, (6) an open golden folding fan, "
             "(7) a golden beckoning cat maneki neko figurine, (8) a jeweled golden crown, (9) a small golden dragon statue")

BG_WIDE = ("Wide horizontal background illustration of a luxurious Edo-period Japanese castle great hall, bright cheerful 3D anime game art, "
           "high camera angle looking slightly down: the lower two thirds is a big empty tatami mat floor with visible mat borders, "
           "the upper third is a row of gorgeous golden fusuma sliding doors painted with cranes and waves, dark wooden pillars at the left and right edges, "
           "exposed ceiling beams with paper lanterns at the very top, warm sunlight, colorful and inviting, "
           "no characters, no people, no text, no watermark, clean empty floor")

BG_TALL = ("Vertical portrait background illustration of a luxurious Edo-period Japanese castle great hall, bright cheerful 3D anime game art, "
           "high camera angle looking down: the lower two thirds is a big empty tatami mat floor with visible mat borders, "
           "the upper part is a row of gorgeous golden fusuma sliding doors painted with cranes and waves, dark wooden pillars at the left and right edges, "
           "warm lantern light, colorful and inviting, no characters, no people, no text, no watermark, clean empty floor")

ICON = ("Mobile game app icon, square, centered cute chibi Japanese daimyo lord with topknot and huge eyebrows in purple and gold kimono holding a golden treasure, "
        "surprised comic expression, bright gold and vermilion red background with radial rays, glossy 3D anime figurine style, "
        "bold and readable at small size, no text, no letters, no border")

JOBS = [
    ('lord-a.png', LORD_A),
    ('lord-b.png', LORD_B),
    ('treasures.png', TREASURES),
    ('bg-hall-wide.png', BG_WIDE),
    ('bg-hall-tall.png', BG_TALL),
    ('icon.png', ICON),
]

def run(job):
    name, p = job
    dest = OUT / name
    r = subprocess.run(['images', p, '--out', str(dest)], capture_output=True, text=True, timeout=300)
    return name, r.returncode, dest.exists(), (r.stdout + r.stderr)[-200:]

sel = [j for j in JOBS if not sys.argv[1:] or j[0] in sys.argv[1:]]
with cf.ThreadPoolExecutor(max_workers=3) as ex:
    for name, code, ok, msg in ex.map(run, sel):
        print(name, code, ok, msg if not ok else '', flush=True)
