# -*- coding: utf-8 -*-
"""Paint the Memory Notebook icon (no external assets, Pillow only)."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
S = 4
W = 256 * S


def sc(v):
    return int(round(v * S))


def rounded_gradient(size, radius, top, bottom):
    w, h = size
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, w - 1, h - 1), radius=radius, fill=255)
    grad = Image.new("RGB", (w, h))
    px = grad.load()
    for y in range(h):
        t = y / float(h - 1)
        # diagonal-friendly vertical blend
        c = tuple(int(top[i] * (1 - t) + bottom[i] * t) for i in range(3))
        for x in range(w):
            px[x, y] = c
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    out.paste(grad, (0, 0), mask)
    return out


bg = rounded_gradient((W, W), sc(54), (37, 103, 89), (19, 63, 55))
img = Image.new("RGBA", (W, W), (0, 0, 0, 0))
img.alpha_composite(bg)

# inner light rim
d = ImageDraw.Draw(img)
d.rounded_rectangle((sc(4), sc(4), W - sc(4) - 1, W - sc(4) - 1), radius=sc(51), outline=(255, 255, 255, 24), width=sc(2))

# soft shadow under the notebook
shadow = Image.new("RGBA", (W, W), (0, 0, 0, 0))
sd = ImageDraw.Draw(shadow)
sd.rounded_rectangle((sc(48), sc(40), sc(210), sc(228)), radius=sc(15), fill=(0, 0, 0, 105))
shadow = shadow.filter(ImageFilter.GaussianBlur(sc(7)))
img.alpha_composite(shadow)

# paper pages behind (two slivers for depth)
d = ImageDraw.Draw(img)
d.rounded_rectangle((sc(57), sc(36), sc(211), sc(219)), radius=sc(13), fill=(214, 197, 163, 255))
d.rounded_rectangle((sc(54), sc(34), sc(209), sc(216)), radius=sc(13), fill=(241, 229, 204, 255))

# cover
COVER = (sc(50), sc(31), sc(205), sc(214))
R = sc(13)
d.rounded_rectangle(COVER, radius=R, fill=(252, 247, 235, 255))
# spine strip clipped to left rounded cover
spine = Image.new("RGBA", (W, W), (0, 0, 0, 0))
sp = ImageDraw.Draw(spine)
sp.rounded_rectangle(COVER, radius=R, fill=(231, 213, 179, 255))
mask = Image.new("L", (W, W), 0)
ImageDraw.Draw(mask).rectangle((0, 0, sc(84), W), fill=255)
mask = Image.composite(mask, Image.new("L", (W, W), 0), spine.split()[3])
img.paste(spine, (0, 0), mask)
d = ImageDraw.Draw(img)
d.rounded_rectangle(COVER, radius=R, outline=(205, 185, 150, 255), width=sc(1))
d.line((sc(84), sc(32), sc(84), sc(213)), fill=(198, 178, 142, 255), width=sc(1))

# binding stitches on spine
for y in (58, 92, 126, 160, 190):
    d.line((sc(60), sc(y), sc(76), sc(y)), fill=(166, 140, 101, 255), width=sc(2))

# golden ribbon bookmark
ribbon = [(sc(172), sc(31)), (sc(192), sc(31)), (sc(192), sc(94)), (sc(182), sc(82)), (sc(172), sc(94))]
d.polygon(ribbon, fill=(226, 166, 62, 255))
d.line((sc(175), sc(33), sc(175), sc(84)), fill=(244, 196, 104, 190), width=sc(1))

# memory tree: trunk + branches + nodes on the cream cover
INK = (29, 84, 73, 255)
GOLD = (214, 148, 55, 255)
CLAY = (194, 94, 68, 255)
TEAL = (57, 137, 121, 255)


def curve(points, fill, width):
    d.line(points, fill=fill, width=sc(width), joint="curve")
    r = sc(width) // 2
    for (x, y) in points:
        d.ellipse((sc(x) - r, sc(y) - r, sc(x) + r, sc(y) + r), fill=fill)


# trunk
curve([(132, 186), (132, 160), (131, 134), (131, 112)], INK, 6)
# two branches
curve([(131, 138), (111, 122), (104, 108), (104, 97)], INK, 5)
curve([(132, 127), (150, 112), (155, 98), (155, 84)], INK, 5)
curve([(132, 157), (148, 146), (154, 136)], INK, 5)

# leaf / memory nodes
for (x, y, r, color) in [
    (104, 82, 12, GOLD), (155, 68, 13, CLAY), (153, 124, 10, TEAL),
    (131, 99, 8, GOLD), (132, 191, 7, CLAY),
]:
    d.ellipse((sc(x - r), sc(y - r), sc(x + r), sc(y + r)), fill=color)
    d.ellipse((sc(x - r + 3), sc(y - r + 2), sc(x - r + 6), sc(y - r + 5)), fill=(255, 255, 255, 95))

out_small = img.resize((256, 256), Image.LANCZOS)
(ROOT / "assets").mkdir(exist_ok=True)
out_small.save(ROOT / "assets" / "app.ico", format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
out_small.save(ROOT / "assets" / "icon-preview.png")
print("icon written")
