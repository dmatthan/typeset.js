#!/usr/bin/env python3
"""Draws the shadows of panels and menus (`.lift` in tokens.css) as 9-slice images. They are images
because WebKitGTK blurs a CSS box-shadow again in every frame in which something near it is repainted.

    python3 scripts/make-shadows.py      needs Pillow (scripts/requirements.txt)

Each image is cut from a large rounded card drawn with its shadow, at three times the size, so that
it is sharp on a phone. The corners of the image are the card's corners, and its edges are cut from
the middle of the card's sides. The area of the card itself is transparent, because the card draws
its own background. That area has the card's corner radius, so there is an image for each radius in
use.

    shadow-16.png   panels and sheets (16 px corners)       border-image: … 192 / 64px, inset -48px
    shadow-12.png   cards, toasts, chips (12 px corners)    the same
"""
import os
from PIL import Image, ImageChops, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'ui')
S = 3          # image pixels per CSS px
AA = 4         # supersampling for the card's edge
INK = (12, 14, 22)


def card_mask(w, h, radii, scale):
    """The card's shape as an antialiased mask at `scale`. `radii` are the corners' in CSS px: top left,
    top right, bottom right, bottom left."""
    big = Image.new('L', (w * scale * AA, h * scale * AA), 0)
    d = ImageDraw.Draw(big)
    tl, tr, br, bl = (r * scale * AA for r in radii)
    W, H = big.size
    d.rectangle([0, 0, W - 1, H - 1], fill=255)
    for (cx, cy, r, sx, sy) in ((tl, tl, tl, 0, 0), (W - tr, tr, tr, W - tr, 0), (W - br, H - br, br, W - br, H - br), (bl, H - bl, bl, 0, H - bl)):
        if r <= 0:
            continue
        d.rectangle([sx, sy, sx + r - 1, sy + r - 1], fill=0)
        d.pieslice([cx - r, cy - r, cx + r - 1, cy + r - 1], 0, 360, fill=255)
    return big.resize((w * scale, h * scale), Image.LANCZOS)


def shadow(name, radii, margin, inner, layers):
    """Writes the image `name`. The shadow reaches `margin` CSS px outside the card, and a corner slice
    covers `inner` CSS px of the card, which is at least its largest radius. `layers` are the parts of
    the shadow: vertical offset, blur (sigma) and opacity."""
    size = 360                                # the virtual card, CSS px
    full = size + 2 * margin
    mask = card_mask(size, size, radii, S)
    alpha = Image.new('L', (full * S, full * S), 0)
    for dy, sigma, a in layers:
        layer = Image.new('L', (full * S, full * S), 0)
        layer.paste(mask.point(lambda v: int(v * a)), (margin * S, (margin + dy) * S))
        layer = layer.filter(ImageFilter.GaussianBlur(sigma * S))
        # both shadows, one over the other: a + b - ab
        alpha = ImageChops.screen(alpha, layer)
    # transparent where the card is
    hole = Image.new('L', (full * S, full * S), 0)
    hole.paste(mask, (margin * S, margin * S))
    alpha = Image.composite(Image.new('L', alpha.size, 0), alpha, hole)
    rgba = Image.new('RGBA', alpha.size, INK + (0,))
    rgba.putalpha(alpha)
    c = (margin + inner) * S                  # a corner slice, image px
    mid = (full * S) // 2
    out = Image.new('RGBA', (2 * c + S, 2 * c + S), INK + (0,))
    # corners
    out.paste(rgba.crop((0, 0, c, c)), (0, 0))
    out.paste(rgba.crop((full * S - c, 0, full * S, c)), (c + S, 0))
    out.paste(rgba.crop((0, full * S - c, c, full * S)), (0, c + S))
    out.paste(rgba.crop((full * S - c, full * S - c, full * S, full * S)), (c + S, c + S))
    # edges: one CSS px from the middle of each side
    out.paste(rgba.crop((mid, 0, mid + S, c)), (c, 0))
    out.paste(rgba.crop((mid, full * S - c, mid + S, full * S)), (c, c + S))
    out.paste(rgba.crop((0, mid, c, mid + S)), (0, c))
    out.paste(rgba.crop((full * S - c, mid, full * S, mid + S)), (c + S, c))
    out.save(os.path.join(OUT, name), optimize=True)
    print(name, out.size, 'slice', c, 'px =', margin + inner, 'CSS px')


# a sharp shadow close to the edge, and a soft one further down
LAYERS = [(1, 1.0, 0.10), (12, 14, 0.20)]
shadow('shadow-16.png', (16, 16, 16, 16), 48, 16, LAYERS)
shadow('shadow-12.png', (12, 12, 12, 12), 48, 16, LAYERS)
