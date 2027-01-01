"""Cuts the little buildings of the place icons out of their dark card.  python tools/cut_icons.py <dark atlas.webp> <out.webp>   (Pillow, numpy)"""
import sys
import numpy as np
from PIL import Image, ImageFilter

CELL = 128
im = np.asarray(Image.open(sys.argv[1]).convert("RGB")).astype(float)
out = np.zeros((*im.shape[:2], 4), np.uint8)


def grow(seed, where):
    while True:
        g = seed.copy()
        g[1:] |= seed[:-1]; g[:-1] |= seed[1:]; g[:, 1:] |= seed[:, :-1]; g[:, :-1] |= seed[:, 1:]
        g &= where | seed
        if (g == seed).all():
            return seed
        seed = g


for y in range(0, im.shape[0], CELL):
    for x in range(0, im.shape[1], CELL):
        a = im[y:y + CELL, x:x + CELL]
        bg = np.median(np.concatenate([a[:6].reshape(-1, 3), a[-6:].reshape(-1, 3)]), 0)
        d = np.abs(a - bg).max(2)
        edge = np.ones((CELL, CELL), bool); edge[5:-5, 5:-5] = False
        hole = grow(edge, d < 26)
        rest = (d < 12) & ~hole                                  # card seen through arches and wires
        while rest.any():
            s = np.zeros_like(rest); s[tuple(np.argwhere(rest)[0])] = True
            s = grow(s, rest); rest &= ~s
            if s.sum() >= 14:
                hole |= grow(s, d < 20)
        A = Image.fromarray(((~hole) * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(.7))
        A = np.asarray(A).astype(float) / 255
        out[y:y + CELL, x:x + CELL] = np.dstack([np.clip((a - 128) * 1.06 + 138, 0, 255), A * 255]).astype(np.uint8)
Image.fromarray(out, "RGBA").save(sys.argv[2], quality=90, method=6)
