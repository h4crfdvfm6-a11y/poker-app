"""Draws the Shark Club chip sign (a fin rising from two waves) as a tiny font.

Only needed when the drawing changes:
    pip install fonttools brotli shapely svgpathtools
    python3 scripts/make-chip-sign.py
Then paste the printed text into src/app/chip-sign.css.
The drawing is Shark Club's own.
"""
import base64
import io

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union
from svgpathtools import parse_path

CODE = 0xEC01  # private-use letter, the same as CHIP_SIGN in src/lib/money.ts
FIN = "M20 74 C31 52 33 20 68 8 C59 24 58 38 62 50 C54 46 45 47 38 53 C34 58 32 66 31 74 Z"
WAVES = [
    ("M12 62 C22 54 31 54 40 61 C49 68 59 69 70 60", 9),
    ("M12 88 C22 80 31 80 40 87 C49 94 59 95 70 86", 11),
]


def points(d, steps=14):
    return [(seg.point(i / steps).real, seg.point(i / steps).imag) for seg in parse_path(d) for i in range(steps + 1)]


shape = unary_union([Polygon(points(FIN)).buffer(0)] + [LineString(points(d)).buffer(w / 2, 6) for d, w in WAVES])
shape = shape.simplify(0.12)
# 8 (top of the fin) .. 97 (bottom wave) becomes the height of a number, 730 units
SCALE = 730 / 89


def font_xy(x, y):
    return round((x - 3) * SCALE), round((97 - y) * SCALE) - 10


pen = TTGlyphPen(None)
for poly in getattr(shape, "geoms", [shape]):
    for ring, clockwise in [(poly.exterior, True)] + [(r, False) for r in poly.interiors]:
        pts = [font_xy(x, y) for x, y in ring.coords[:-1]]
        area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1]))
        if (area < 0) != clockwise:
            pts.reverse()
        pen.moveTo(pts[0])
        for p in pts[1:]:
            pen.lineTo(p)
        pen.closePath()

fb = FontBuilder(1000, isTTF=True)
fb.setupGlyphOrder([".notdef", "chip"])
fb.setupCharacterMap({CODE: "chip"})
fb.setupGlyf({".notdef": TTGlyphPen(None).glyph(), "chip": pen.glyph()})
fb.setupHorizontalMetrics({".notdef": (500, 0), "chip": (650, 0)})
fb.setupHorizontalHeader(ascent=800, descent=-200)
fb.setupNameTable({"familyName": "Shark Chip", "styleName": "Regular"})
fb.setupOS2(sTypoAscender=800, sTypoDescender=-200, sTypoLineGap=0, usWinAscent=800, usWinDescent=200)
fb.setupPost()
fb.font.flavor = "woff2"
fb.font["head"].created = fb.font["head"].modified = 0
fb.font.recalcTimestamp = False
out = io.BytesIO()
fb.save(out)
print(base64.b64encode(out.getvalue()).decode())
