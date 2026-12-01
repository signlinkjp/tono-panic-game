#!/usr/bin/env python3
"""Slice an AI-generated pose sheet (white background) into transparent WebP cels.

Usage:
  python3 tools/slice_sheet.py SHEET.png OUTDIR PREFIX --cols 3 --rows 2 [--names a,b,c,d,e,f]
      [--trim] [--size 512]

Background removal: flood fill from the border over near-white pixels (tolerant of
JPEG-ish noise), feather the edge, then trim to the alpha bounding box so every cel
keeps a consistent character height when rendered by CSS.
"""
import sys, argparse
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

def background_alpha(rgb: Image.Image, thresh=236, sat=12):
    a = np.asarray(rgb.convert('RGB')).astype(np.int16)
    h, w, _ = a.shape
    mn = a.min(axis=2)
    mx = a.max(axis=2)
    near_white = (mn >= thresh) & ((mx - mn) <= sat)
    # flood fill from borders across near-white
    from collections import deque
    seen = np.zeros((h, w), bool)
    dq = deque()
    for x in range(w):
        for y in (0, h - 1):
            if near_white[y, x] and not seen[y, x]:
                seen[y, x] = True; dq.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if near_white[y, x] and not seen[y, x]:
                seen[y, x] = True; dq.append((y, x))
    while dq:
        y, x = dq.popleft()
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            ny, nx = y + dy, x + dx
            if 0 <= ny < h and 0 <= nx < w and near_white[ny, nx] and not seen[ny, nx]:
                seen[ny, nx] = True; dq.append((ny, nx))
    alpha = np.where(seen, 0, 255).astype(np.uint8)
    # soften the 1px boundary
    im = Image.fromarray(alpha)
    im = im.filter(ImageFilter.GaussianBlur(1.1))
    return np.asarray(im)

def main():
    p = argparse.ArgumentParser()
    p.add_argument('sheet'); p.add_argument('outdir'); p.add_argument('prefix')
    p.add_argument('--cols', type=int, default=3); p.add_argument('--rows', type=int, default=2)
    p.add_argument('--names', default='')
    p.add_argument('--size', type=int, default=520, help='max side of the trimmed cel')
    p.add_argument('--pad', type=int, default=6)
    p.add_argument('--thresh', type=int, default=236)
    p.add_argument('--sat', type=int, default=12)
    a = p.parse_args()
    src = Image.open(a.sheet).convert('RGB')
    W, H = src.size
    alpha = background_alpha(src, a.thresh, a.sat)
    rgba = np.dstack([np.asarray(src), alpha])
    outdir = Path(a.outdir); outdir.mkdir(parents=True, exist_ok=True)
    names = [n for n in a.names.split(',') if n]
    cw, ch = W / a.cols, H / a.rows
    made = []
    for i in range(a.cols * a.rows):
        c, r = i % a.cols, i // a.cols
        cell = Image.fromarray(rgba[int(r * ch):int((r + 1) * ch), int(c * cw):int((c + 1) * cw)])
        bbox = cell.getchannel('A').getbbox()
        if not bbox:
            continue
        x0, y0, x1, y1 = bbox
        x0 = max(0, x0 - a.pad); y0 = max(0, y0 - a.pad)
        x1 = min(cell.width, x1 + a.pad); y1 = min(cell.height, y1 + a.pad)
        cel = cell.crop((x0, y0, x1, y1))
        scale = a.size / max(cel.size)
        if scale < 1:
            cel = cel.resize((max(1, round(cel.width * scale)), max(1, round(cel.height * scale))), Image.LANCZOS)
        name = names[i] if i < len(names) else f'{i}'
        dest = outdir / f'{a.prefix}-{name}.webp'
        cel.save(dest, 'WEBP', quality=90, method=4)
        made.append((dest.name, cel.size))
    for n, s in made:
        print(n, s)

if __name__ == '__main__':
    main()
