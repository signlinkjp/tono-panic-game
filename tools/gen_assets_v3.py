#!/usr/bin/env python3
"""v0.3.0 assets: the morning dojo / noon temple backdrops and the two new wardens.

Sources (downloaded from the image generator):
    downloads/tono-stage-dojo.png        1024x1536  dawn dojo, portrait
    downloads/tono-stage-temple.png       887x1774  noon temple, portrait
    downloads/tono-kunoichi-poses.png    1536x1024  4 poses, white background
    downloads/tono-monk-poses.png        1536x1024  4 poses (2x2), white background

Backdrops are normalised to the same 2:3 portrait canvas the game already paints the
night room on (100% 100% of the stage), so the data-file fractions line up on every
phone aspect.

The wardens are sliced to transparent WebP. Every pose of one character is trimmed but
left at its natural proportion, because the CSS gives the whole set one height: swapping
sleep -> stir -> alert then keeps the feet planted and only the pose changes. The monk's
"peeking" pose was drawn behind a wooden pillar; the pillar is cropped off here, since it
would have stretched the cel to full height and shrunken the monk.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent))
from slice_sheet import background_alpha  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
DL = ROOT.parents[1] / 'downloads'
SHEETS = ROOT / 'assets' / 'sheets'
IMG = ROOT / 'assets' / 'img'
TARGET = (1024, 1536)      # the portrait canvas the stage paints on


def letterbox(im: Image.Image, size=TARGET, anchor='top') -> Image.Image:
    """Fit the art to the 2:3 canvas: cover the width, crop the height (never squash)."""
    tw, th = size
    scale = tw / im.width
    nw, nh = tw, round(im.height * scale)
    im = im.resize((nw, nh), Image.LANCZOS)
    if nh >= th:
        if anchor == 'top':
            top = 0
        elif anchor == 'center':
            top = (nh - th) // 2
        else:  # bias to the top third: keep the altar, drop empty floor
            top = int((nh - th) * 0.28)
        im = im.crop((0, top, tw, top + th))
    else:
        canvas = Image.new('RGB', size, (12, 8, 24))
        canvas.paste(im, (0, 0))
        im = canvas
    return im


def save_webp(im: Image.Image, name: str, quality=82) -> None:
    dest = IMG / name
    im.save(dest, 'WEBP', quality=quality, method=6)
    print(f'{name:28s} {im.size[0]}x{im.size[1]}  {dest.stat().st_size // 1024}KB')


def stage_images() -> None:
    dojo = Image.open(DL / 'tono-stage-dojo.png').convert('RGB')
    save_webp(letterbox(dojo, anchor='top'), 'bg-dojo-tall.webp')

    temple = Image.open(DL / 'tono-stage-temple.png').convert('RGB')
    # 887x1774 -> width 1024 is an upscale, then keep the altar and most of the tatami
    save_webp(letterbox(temple, anchor='bias'), 'bg-temple-tall.webp')


def slice_cel(sheet: Image.Image, alpha: np.ndarray, box, name: str, scale_to=None) -> None:
    """Cut one pose out of a white-background sheet and save a transparent WebP."""
    x0, y0, x1, y1 = box
    rgb = np.asarray(sheet)[y0:y1, x0:x1]
    a = alpha[y0:y1, x0:x1]
    cel = Image.fromarray(np.dstack([rgb, a]))
    bbox = cel.getchannel('A').getbbox()
    if not bbox:
        raise SystemExit(f'{name}: empty cel')
    pad = 4
    bx0, by0, bx1, by1 = bbox
    cel = cel.crop((max(0, bx0 - pad), max(0, by0 - pad),
                    min(cel.width, bx1 + pad), min(cel.height, by1 + pad)))
    if scale_to and cel.height > scale_to:
        s = scale_to / cel.height
        cel = cel.resize((round(cel.width * s), round(cel.height * s)), Image.LANCZOS)
    # feather the cut edge a touch so white fringes do not show on the dark rooms
    a2 = cel.getchannel('A').filter(ImageFilter.GaussianBlur(0.6))
    cel.putalpha(a2)
    save_webp(cel, name, quality=91)


def warden_images() -> None:
    # ---- kunoichi: one row of four (back / glancing / pointing / front)
    k = Image.open(DL / 'tono-kunoichi-poses.png').convert('RGB')
    W, H = k.size
    a = background_alpha(k)
    cw = W // 4
    for i, name in enumerate(['back', 'glance', 'point', 'front']):
        slice_cel(k, a, (i * cw, 0, (i + 1) * cw, H), f'kunoichi-{name}.webp', 640)

    # ---- monk: 2x2 (back / peeking / pointing / laughing); drop the pillar on the peek
    m = Image.open(DL / 'tono-monk-poses.png').convert('RGB')
    W, H = m.size
    a = background_alpha(m)
    cw, ch = W // 2, H // 2
    cells = {
        'back':   (0, 0, cw, ch),
        'glare':  (cw + 182, 0, W, ch),        # 182 = the wooden pillar's width in the cel (sheet x 893-948)
        'point':  (0, ch, cw, H),
        'laugh':  (cw, ch, W, H),
    }
    for name, box in cells.items():
        slice_cel(m, a, box, f'monk-{name}.webp', 640)


if __name__ == '__main__':
    SHEETS.mkdir(parents=True, exist_ok=True)
    for src, dst in [('tono-kunoichi-poses.png', 'kunoichi.png'), ('tono-monk-poses.png', 'monk.png')]:
        if not (SHEETS / dst).exists():
            Image.open(DL / src).save(SHEETS / dst)
    stage_images()
    warden_images()
