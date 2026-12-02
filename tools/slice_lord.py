#!/usr/bin/env python3
"""Slice the lord's night poses keeping a common frame so the futon stays the same size.

The three cells share the futon, so trimming each cel separately would make the
sleeping / stirring / awake sprites change size. Here every cel is cropped by the
same box (the union of all three alpha bounding boxes) and saved at one scale.
"""
import numpy as np
from pathlib import Path
from PIL import Image
from slice_sheet import background_alpha

ROOT = Path(__file__).resolve().parents[1]
SHEET = ROOT / 'assets' / 'sheets' / 'lord-sleep.png'
OUT = ROOT / 'assets' / 'img'
NAMES = ['sleep', 'stir', 'wake']
COLS, ROWS = 3, 1
SIZE = 560

src = Image.open(SHEET).convert('RGB')
W, H = src.size
alpha = background_alpha(src)
rgba = np.dstack([np.asarray(src), alpha])
cw, ch = W // COLS, H // ROWS
cells = []
union = None
for i in range(COLS):
    cell = Image.fromarray(rgba[0:ch, i * cw:(i + 1) * cw])
    cells.append(cell)
    b = cell.getchannel('A').getbbox()
    if b:
        union = b if union is None else (min(union[0], b[0]), min(union[1], b[1]),
                                         max(union[2], b[2]), max(union[3], b[3]))
pad = 10
x0, y0, x1, y1 = union
box = (max(0, x0 - pad), max(0, y0 - pad), min(cw, x1 + pad), min(ch, y1 + pad))
for name, cell in zip(NAMES, cells):
    cel = cell.crop(box)
    scale = SIZE / max(cel.size)
    if scale < 1:
        cel = cel.resize((round(cel.width * scale), round(cel.height * scale)), Image.LANCZOS)
    dest = OUT / f'lord-{name}.webp'
    cel.save(dest, 'WEBP', quality=92, method=5)
    print(dest.name, cel.size)

# treasure shuriken
sh = Image.open(ROOT / 'assets' / 'sheets' / 'shuriken.png').convert('RGB')
a = background_alpha(sh)
r = Image.fromarray(np.dstack([np.asarray(sh), a]))
b = r.getchannel('A').getbbox()
r = r.crop((max(0, b[0] - 8), max(0, b[1] - 8), min(r.width, b[2] + 8), min(r.height, b[3] + 8)))
s = 520 / max(r.size)
if s < 1:
    r = r.resize((round(r.width * s), round(r.height * s)), Image.LANCZOS)
r.save(OUT / 'treasure-shuriken.webp', 'WEBP', quality=90, method=5)
print('treasure-shuriken.webp', r.size)
