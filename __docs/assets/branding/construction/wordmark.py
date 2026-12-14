#!/usr/bin/env python3
"""Outline the "Dayside Station" wordmark and build the horizontal lockups.

Needs fontTools and uharfbuzz (pip install fonttools uharfbuzz). The face is Gabarito
ExtraBold (weight 800), read from Gabarito-VariableFont_wght.ttf in the branding folder
(SIL Open Font License, see OFL.txt). The output SVGs contain outlines, so viewers do
not need the font installed. Set RC_FONT, WEIGHT, SUFFIX or OUT_DIR to try other faces.

Outputs (folder above this script):
  logo-lockup-dayside.svg         ink wordmark, for light backgrounds
  logo-lockup-dayside-light.svg   paper wordmark, for dark backgrounds
  logo-wordmark-dayside.svg       wordmark alone, ink
  logo-lockup-dayside-stacked.svg, -stacked-light.svg   compact two-line lockups
"""
import io, os, re, sys

_argv = sys.argv
sys.argv = ["build.py", "D"]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build as mark_geom  # noqa: E402
sys.argv = _argv

import uharfbuzz as hb
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.dirname(HERE)
FONT = os.environ.get("RC_FONT", os.path.join(OUT, "Gabarito-VariableFont_wght.ttf"))
NAME = "Dayside Station"
INK, PAPER = "#1D1F1C", "#FAF8F3"
WEIGHT = int(os.environ.get("WEIGHT", "800"))
SUFFIX = os.environ.get("SUFFIX", "")          # e.g. "-gabarito" for an alternate face
OUT = os.environ.get("OUT_DIR", OUT)

# Layout. The mark is 479.25 tall, as in the previous lockup.
PAD = 22
MARK_H = 479.25
GAP = 150                  # mark to wordmark
CAP_H = 276                # cap height, matches the previous lockup


def shape(text=None, cap_h=None):
    text = text or NAME
    cap_h = cap_h or CAP_H
    tt = TTFont(FONT)
    tt = instancer.instantiateVariableFont(tt, {"wght": WEIGHT})
    buf = io.BytesIO()
    tt.save(buf)
    blob = hb.Blob(buf.getvalue())
    face = hb.Face(blob)
    font = hb.Font(face)
    b = hb.Buffer()
    b.add_str(text)
    b.guess_segment_properties()
    hb.shape(font, b, {"kern": True, "liga": False})
    upm = tt["head"].unitsPerEm
    cap = tt["OS/2"].sCapHeight
    scale = cap_h / cap
    gs = tt.getGlyphSet()
    order = tt.getGlyphOrder()
    x = 0
    paths = []
    letters = []
    for info, pos in zip(b.glyph_infos, b.glyph_positions):
        name = order[info.codepoint]
        pen = SVGPathPen(gs, ntos=lambda v: ("%.2f" % v).rstrip("0").rstrip("."))
        tp = TransformPen(pen, (scale, 0, 0, -scale, (x + pos.x_offset) * scale, 0))
        gs[name].draw(tp)
        d = pen.getCommands()
        if d:
            paths.append(d)
            # the same glyph at x = 0, with its pen position kept separately, for letter-spacing animation
            pen0 = SVGPathPen(gs, ntos=lambda v: ("%.2f" % v).rstrip("0").rstrip("."))
            gs[name].draw(TransformPen(pen0, (scale, 0, 0, -scale, 0, 0)))
            letters.append({"d": pen0.getCommands(), "x": round((x + pos.x_offset) * scale, 2)})
        x += pos.x_advance
    shape.letters = letters
    return " ".join(paths), x * scale, scale


def mark_inner():
    s = open(os.path.join(os.path.dirname(HERE), "logo-sun-earth-constructed-D.svg")).read()
    inner = re.search(r"<svg[^>]*>(.*)</svg>", s, re.S).group(1)
    return inner


def lockup(fill):
    d, width, scale = shape()
    base_y = PAD + MARK_H / 2 + CAP_H / 2          # cap height centred on the mark
    tx = PAD + MARK_H + GAP
    total_w = tx + width + PAD
    total_h = MARK_H + 2 * PAD
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {total_w:.2f} {total_h:.2f}" '
            f'width="{total_w:.0f}" height="{total_h:.0f}"><title>{NAME}</title>'
            f'<svg x="{PAD}" y="{PAD}" width="{MARK_H}" height="{MARK_H}" viewBox="26 26 460 460">{mark_inner()}</svg>'
            f'<path transform="translate({tx:.2f},{base_y:.2f})" d="{d}" fill="{fill}"/></svg>\n')


STACK_CAP = 160       # cap height of each line
STACK_GAP = 64        # baseline of line 1 to cap top of line 2
STACK_X = 120         # mark to text


def lockup_stacked(fill):
    """Two lines, left aligned. The middle of the gap between the lines sits on the
    horizon of the mark (the centre of the white gap between sun and earth)."""
    d1, w1, _ = shape("Dayside", STACK_CAP)
    d2, w2, _ = shape("Station", STACK_CAP)
    k = MARK_H / 460                                                   # mark svg units to lockup units
    horizon = PAD + MARK_H / 2 + (mark_geom.GAP / 2) * mark_geom.PXU * k
    base1 = horizon - STACK_GAP / 2
    base2 = horizon + STACK_GAP / 2 + STACK_CAP
    tx = PAD + MARK_H + STACK_X
    total_w = tx + max(w1, w2) + PAD
    total_h = MARK_H + 2 * PAD
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {total_w:.2f} {total_h:.2f}" '
            f'width="{total_w:.0f}" height="{total_h:.0f}"><title>{NAME}</title>'
            f'<svg x="{PAD}" y="{PAD}" width="{MARK_H}" height="{MARK_H}" viewBox="26 26 460 460">{mark_inner()}</svg>'
            f'<path transform="translate({tx:.2f},{base1:.2f})" d="{d1}" fill="{fill}"/>'
            f'<path transform="translate({tx:.2f},{base2:.2f})" d="{d2}" fill="{fill}"/></svg>\n')


def wordmark(fill):
    d, width, scale = shape()
    asc = CAP_H * 1.1
    desc = CAP_H * 0.35
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 {-asc:.1f} {width:.1f} {asc+desc:.1f}" '
            f'width="{width:.0f}" height="{asc+desc:.0f}"><title>{NAME}</title>'
            f'<path d="{d}" fill="{fill}"/></svg>\n')


if __name__ == "__main__":
    open(os.path.join(OUT, f"logo-lockup-dayside{SUFFIX}.svg"), "w").write(lockup(INK))
    open(os.path.join(OUT, f"logo-lockup-dayside-light{SUFFIX}.svg"), "w").write(lockup(PAPER))
    open(os.path.join(OUT, f"logo-wordmark-dayside{SUFFIX}.svg"), "w").write(wordmark(INK))
    open(os.path.join(OUT, f"logo-lockup-dayside-stacked{SUFFIX}.svg"), "w").write(lockup_stacked(INK))
    open(os.path.join(OUT, f"logo-lockup-dayside-stacked-light{SUFFIX}.svg"), "w").write(lockup_stacked(PAPER))
    # per-letter outlines for the motion lockup (read by motion.py, which has no font tools)
    import json
    shape(NAME, CAP_H)
    data = {"cap_h": CAP_H, "letters": shape.letters}
    os.makedirs(os.path.join(HERE, "data"), exist_ok=True)
    json.dump(data, open(os.path.join(HERE, "data", "wordmark-letters.json"), "w"))
    print("wrote lockups")
