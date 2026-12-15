#!/usr/bin/env python3
"""Build the Dayside Station brand identity guide (HTML, then PDF through headless Chrome).

Before running, build the assets it references:
  python3 construction/build.py D
  python3 construction/social.py
  python3 construction/android.py
  python3 construction/html.py        (logo-construction.html; run it after android.py)
  python construction/wordmark.py     (needs fonttools and uharfbuzz; reads Gabarito from this folder)
Body text is Roboto. Download it and point ROBOTO_FONT at the file (default /tmp/sun/fonts/Roboto.ttf):
  https://github.com/google/fonts/raw/main/ofl/roboto/Roboto%5Bwdth,wght%5D.ttf
Then:  python3 brand-guide/guide.py
The PNGs, logo-construction.html, this guide's HTML and PDF and the bumper MP4 are build
outputs: gitignored, never committed. See ../README.md.
"""
import os, subprocess, sys

sys.argv = ["build.py", "D"]
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "construction"))
import build as b  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = "Dayside Station"
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
PDF = os.path.join(HERE, "Dayside-Station-Brand-Guide.pdf")

ROBOTO = os.environ.get("ROBOTO_FONT", "/tmp/sun/fonts/Roboto.ttf")
if not os.path.exists(ROBOTO):
    sys.exit("Roboto font not found. Set ROBOTO_FONT to the file (see the docstring).")
INK, PAPER = "#1D1F1C", "#FAF8F3"
COLORS = [
    ("Sun Red", b.C_RAY, "Rays", "Primary"),
    ("Sun Yellow", b.C_RING, "Ring", "Primary"),
    ("Field Green", b.C_GREEN, "Earth band", "Primary"),
    ("Deep Green", b.C_CORE, "Earth core", "Primary"),
    ("Sky Blue", b.C_BLUE, "Outer earth band", "Primary"),
    ("Ink", INK, "Text, dark backgrounds", "Neutral"),
    ("Paper", PAPER, "Light backgrounds", "Neutral"),
]


def rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def cmyk(h):
    r, g, bl = [v / 255 for v in rgb(h)]
    k = 1 - max(r, g, bl)
    if k >= 1:
        return (0, 0, 0, 100)
    c = (1 - r - k) / (1 - k)
    m = (1 - g - k) / (1 - k)
    y = (1 - bl - k) / (1 - k)
    return tuple(round(100 * v) for v in (c, m, y, k))


def text_on(h):
    r, g, bl = rgb(h)
    return "#1D1F1C" if (0.299 * r + 0.587 * g + 0.114 * bl) > 150 else "#FAF8F3"


swatches = "".join(
    f'<div class="sw" style="background:{h};color:{text_on(h)}{";border:1px solid #d8d2c4" if h == PAPER else ""}">'
    f'<b>{n}</b><span>{role}</span><span class="m">{h}</span>'
    f'<span class="m">RGB {" ".join(map(str, rgb(h)))}</span>'
    f'<span class="m">CMYK {" ".join(map(str, cmyk(h)))}</span></div>'
    for n, h, role, _ in COLORS)

bands = [("Sun hole", "0 to 5", b.HOLE), ("Sun ring (yellow)", "5 to 15", b.RING - b.HOLE),
         ("Earth core (deep green)", "0 to 10", b.CORE),
         ("Earth band (field green)", "10 to 20", b.GREEN - b.CORE),
         ("Earth outer band (sky blue)", "20 to 25", b.BLUE - b.GREEN)]
band_rows = "".join(
    f"<tr><td>{n}</td><td>{r}u</td><td>{w}u</td><td>{w / b.HOLE:g} × hole</td></tr>" for n, r, w in bands)

CSS = f"""
@font-face{{font-family:Gabarito;src:url('../Gabarito-VariableFont_wght.ttf');font-weight:400 900}}
@font-face{{font-family:Roboto;src:url('file://{ROBOTO}');font-weight:100 900;font-stretch:75% 100%}}
@page{{size:1280px 720px;margin:0}}
*{{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}}
body{{counter-reset:pg}}
.page{{counter-increment:pg}}
.pn::after{{content:counter(pg)}}
html,body{{margin:0;font-family:Roboto,system-ui,sans-serif;color:{INK};background:{PAPER}}}
.page{{width:1280px;height:720px;position:relative;overflow:hidden;page-break-after:always;break-after:page;padding:56px 72px;background:{PAPER}}}
.page.dark{{background:{INK};color:{PAPER}}}
h1,h2,h3,.sw b,.kicker,.display{{font-family:Gabarito,system-ui,sans-serif}}
.kicker{{font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:#7a6f5a;font-weight:600}}
.dark .kicker{{color:#a39d8e}}
h1{{font-size:56px;margin:8px 0 12px;font-weight:800;letter-spacing:-.01em}}
h2{{font-size:40px;margin:6px 0 14px;font-weight:800;letter-spacing:-.01em}}
h3{{font-size:20px;margin:0 0 6px;font-weight:700}}
p{{font-size:18px;line-height:1.5;margin:0 0 12px;max-width:62ch}}
.small{{font-size:14px;line-height:1.45}}
.foot{{position:absolute;left:72px;right:72px;bottom:28px;display:flex;justify-content:space-between;font-size:12px;color:#8b8472}}
.dark .foot{{color:#8b8472}}
.row{{display:flex;gap:28px;align-items:flex-start}}
.col{{flex:1}}
table{{border-collapse:collapse;font-size:15px;background:#fff}}
td,th{{border:1px solid #ddd6c6;padding:7px 12px;text-align:left}}
th{{background:#efe9db}}
.sw{{width:158px;height:230px;padding:14px;display:flex;flex-direction:column;gap:3px;font-size:13px;border-radius:6px}}
.sw b{{font-size:17px}} .sw .m{{font-family:ui-monospace,Menlo,monospace;font-size:12px;opacity:.9}}
.sw span:first-of-type{{margin-bottom:auto}}
.tile{{display:flex;align-items:center;justify-content:center;border:1px solid #ddd6c6;border-radius:6px}}
code{{background:#ece6d8;padding:1px 6px;border-radius:3px;font-size:.9em}}
.dark code{{background:#33362f}}
.dont{{position:relative}}
.dont .x{{position:absolute;top:6px;right:8px;color:#c0392b;font-weight:800;font-size:22px}}
.cap{{font-size:13px;margin-top:6px}}
"""


def page(n, kicker, title, body, dark=False):
    cls = "page dark" if dark else "page"
    return (f'<section class="{cls}"><div class="kicker">{kicker}</div><h2>{title}</h2>{body}'
            f'<div class="foot"><span>{NAME} brand identity guide</span><span class="pn"></span></div></section>')


MARK = "../logo-sun-earth-constructed-D.svg"
LOCK = "../logo-lockup-dayside.svg"
LOCKL = "../logo-lockup-dayside-light.svg"
WORD = "../logo-wordmark-dayside.svg"
SHEET = "../logo-construction-sheet-D.svg"
import base64
MASK = "data:image/svg+xml;base64," + base64.b64encode(
    open(os.path.join(HERE, "..", "android", "ic_stat_daylight.svg"), "rb").read()).decode()


import base64 as _b64


def _uri(svg):
    return "data:image/svg+xml;base64," + _b64.b64encode(svg.encode()).decode()


def _wrap(inner):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">'
            f'{b.DEFS}<g transform="translate(256,256) scale({b.f(b.PXU)})">{inner}</g></svg>')


def _sun(rot=0.0):
    rays = "".join(f'<path d="{b.ray_path()}" fill="{b.C_RAY}" transform="rotate({b.f(a + rot)})"/>' for a in b.ray_angles)
    ring = (f'<path fill-rule="evenodd" fill="{b.C_RING}" d="M{-b.RING},0 a{b.RING},{b.RING} 0 1 0 {2*b.RING},0 '
            f'a{b.RING},{b.RING} 0 1 0 {-2*b.RING},0 Z M{-b.HOLE},0 a{b.HOLE},{b.HOLE} 0 1 0 {2*b.HOLE},0 '
            f'a{b.HOLE},{b.HOLE} 0 1 0 {-2*b.HOLE},0 Z"/>')
    return f'<g clip-path="url(#sun)">{rays}{ring}</g>'


def _earth():
    layers = b.disc(b.BLUE, b.C_BLUE) + b.disc(b.GREEN, b.C_GREEN) + b.disc(b.CORE, b.C_CORE)
    return f'<g clip-path="url(#earth)">{layers}</g>'


SUN_ONLY = _uri(_wrap(_sun()))
EARTH_ONLY = _uri(_wrap(_earth()))
SUN_GHOST = [_uri(_wrap(_sun(r))) for r in (30, 15)]
ICON = MASK   # pure two-tone notification icon (white on transparent)

EASE = "cubic-bezier(0.22, 1, 0.36, 1)"
SPIN_EASE = "cubic-bezier(0.2, 0.4, 0.3, 1)"
T = dict(idle_deg_per_s=5)
pages = []

# 1 cover
pages.append(f'''<section class="page" style="display:flex;flex-direction:column;justify-content:center;gap:28px">
<div class="kicker">Brand identity guide · Version 1.0</div>
<img src="{LOCK}" style="width:900px;display:block">
<p style="max-width:60ch;color:#5d5748">How to use the Dayside Station mark, name, colour and type. Everything in this guide is generated from the construction files, so the numbers can be checked.</p>
</section>''')

# 2 the mark
pages.append(page(2, "The mark", "A sun over a section of earth", f'''
<div class="row"><div class="col"><p>The mark is a rayed sun above a horizon line, over a half-disc of earth. The sun is the upper half of a circle. The earth is the lower half, cut off just under the horizon.</p>
<p>Every part of the mark is built from one set of concentric circles and one triangle, so it can be redrawn, scaled or simplified without guessing. The symbolism pages explain what it can mean. The construction pages show how it is drawn.</p>
<p><b>Name.</b> {NAME}. Two words, capital S, set in the wordmark lettering. Do not retype it in running text with a logo font.</p></div>
<div class="tile" style="width:430px;height:430px;background:#fff"><img src="{MARK}" style="width:380px"></div></div>'''))


def marker(n, x_u, y_u, size=400):
    k = size / 512 * b.PXU
    return (f'<div style="position:absolute;left:{size/2 + x_u*k - 12:.0f}px;top:{size/2 + y_u*k - 12:.0f}px;'
            f'width:24px;height:24px;border-radius:50%;background:{INK};color:{PAPER};font-weight:700;'
            f'font-size:14px;display:flex;align-items:center;justify-content:center;border:2px solid {PAPER}">{n}</div>')


def reading(n, head, body):
    return (f'<div style="display:flex;gap:12px;margin-bottom:11px"><div style="flex:none;width:24px;height:24px;border-radius:50%;'
            f'background:{INK};color:{PAPER};font-weight:700;font-size:14px;display:flex;align-items:center;justify-content:center">{n}</div>'
            f'<div class="small"><b>{head}.</b> {body}</div></div>')


# symbolism 1: the core reading
pages.append(page(0, "Symbolism", "A sun that governs, a ground that holds", f'''
<div class="row"><div style="position:relative;width:400px;height:400px;flex:none;background:#fff;border:1px solid #ddd6c6;border-radius:6px">
<img src="{MARK}" style="width:400px">
{marker(1, -7.07, -7.07)}{marker(2, 0, -25)}{marker(3, 17, 0.2)}{marker(4, 9.5, 12)}{marker(5, 0, 0)}</div>
<div class="col" style="padding-top:2px">
{reading(1, "The sun", "A star above the horizon, reaching up into the sky. It is distant, and it governs: the point everything else is measured from. In the system, the part that sets the rules.")}
{reading(2, "The rays", "Emission. What the sun sends out, eight ways at once. Signals, light, instructions. They read as broadcast, and as reach.")}
{reading(3, "The horizon", "The thin gap where the two halves meet. It separates them and joins them in the same line.")}
{reading(4, "The earth", "Solid and fixed. Ground, home, the place things land. Its bowl also reads as a satellite dish, turned up to receive what the sun sends.")}
{reading(5, "The shared center", "Both halves are drawn from one point. The sun and the earth keep the same rings: one governs and one holds, in one system.")}
<p class="small" style="margin-top:6px"><b>Send above, receive below.</b> The arcs alternate. The sun's ring bulges up, the earth's bowl bulges down, so the halves complement each other. A station is a place that sends and receives. Read as client and server, the sun is the source and the earth is where it is used: the rooms, devices and household. The name's own meaning fits too: the dayside is the half of a planet that faces its sun.</p>
</div></div>'''))


import math as _m
_o = 256
_r = b.HOLE * b.PXU
_bowl = b.GREEN * b.PXU
_lines = "".join(
    f'<line x1="{_o}" y1="{_o}" x2="{_o + _bowl*_m.cos(_m.radians(a)):.1f}" y2="{_o + _bowl*_m.sin(_m.radians(a)):.1f}" '
    f'stroke="{b.C_RAY}" stroke-width="3" stroke-dasharray="9 7" opacity=".7"/>' for a in (35, 65, 90, 115, 145))
dish_overlay = (
    f'<svg viewBox="0 0 512 512" style="position:absolute;width:190px;height:190px">{_lines}'
    f'<path d="M{_o-_r:.1f},{_o} A{_r:.1f},{_r:.1f} 0 0 1 {_o+_r:.1f},{_o} Z" fill="{b.C_RAY}"/></svg>')

# symbolism 2: squint test
def card(title, body, inner, dark=False):
    bg = "#fff"
    return (f'<div style="width:218px"><div class="tile" style="position:relative;height:218px;background:{bg}">{inner}</div>'
            f'<h3 style="margin-top:10px;font-size:17px">{title}</h3><div class="small">{body}</div></div>')


house_overlay = (
    '<svg viewBox="0 0 512 512" style="position:absolute;left:0;top:0;width:218px;height:218px">'
    '<polygon points="32,256 256,32 480,256" fill="none" stroke="#E11D48" stroke-width="5" stroke-dasharray="14 10"/>'
    '<path d="M166.4,278.4 A89.6,89.6 0 0 0 345.6,278.4" fill="none" stroke="#E11D48" stroke-width="5" stroke-dasharray="14 10"/></svg>')

pages.append(page(0, "Symbolism", "What you can see when you squint", f'''
<div style="display:flex;gap:16px">
{card("A house", "The three tips on the horizon and the apex form a roof, a right triangle with a 45° pitch. The open centre of the earth band is a door arch. Clearest in the two-tone icon.",
      f'<img src="{ICON}" style="width:190px;filter:invert(1)">{house_overlay}')}
{card("A satellite dish", "The lower bowl is a dish facing up toward the sun. The notch in the sun sits where a dish keeps its feed, at the focus. A ground station reaching a distant source.",
      f'<img src="{SUN_ONLY}" style="position:absolute;width:190px;opacity:.18"><img src="{EARTH_ONLY}" style="position:absolute;width:190px">{dish_overlay}')}
{card("A flower in a bed", "The ring and rays are a bloom, the green band is its bed. Growth, flourishing, turning toward the sun.",
      f'<img src="{EARTH_ONLY}" style="position:absolute;width:190px;opacity:.25"><img src="{SUN_ONLY}" style="position:absolute;width:190px">')}
{card("A gear or blade", "Eight teeth around a hub. Set spinning, the sun is a cog: machinery that works. Sometimes in view, sometimes not.",
      f'<img src="{SUN_GHOST[0]}" style="position:absolute;width:190px;opacity:.18"><img src="{SUN_GHOST[1]}" style="position:absolute;width:190px;opacity:.35"><img src="{SUN_ONLY}" style="position:absolute;width:190px">')}
{card("An unfinished circle", "The two halves almost close a circle. The gap is left open on purpose. It stands for the person using it: someone seeking wholeness, completion and a better balance, and still a work in progress.",
      f'<img src="{MARK}" style="position:absolute;width:190px"><svg viewBox="0 0 512 512" style="position:absolute;width:190px;height:190px"><circle cx="256" cy="256" r="224" fill="none" stroke="#7a6f5a" stroke-width="3" stroke-dasharray="8 8"/></svg>')}
</div>
<p class="small" style="margin-top:22px;max-width:100ch">These are readings that appear when you look at the mark. They were not all designed in, and none needs to be explained to be enjoyed. The house reading is accurate to the drawing: the tips at 0°, 90° and 180° sit on a circle, so the triangle between them is a right triangle.</p>'''))

# symbolism 3: further readings, cautions, motion
rows = [
    ("Dawn", "A sun on the horizon is the start of the day. Routines, mornings, the first thing a household does."),
    ("A cutaway", "\"A section of earth\" is how an architect or engineer shows the inside of a thing. It fits a system you host yourself and can open up."),
    ("Hub and spokes", "Eight rays from one center, in every direction. One place connected to many devices."),
    ("A compass", "Eight points around a middle. Orientation, finding your way home."),
    ("Layers", "Concentric bands from a core outward read as a stack, each layer resting on the one inside."),
    ("Self-reliance", "A sun, a patch of ground and a dish: your own light, your own ground, your own signal."),
    ("A beacon", "A station that keeps a light on for the household."),
    ("A pinwheel", "The 36.87° tilt makes the rays look mid-turn, as if the mark were already moving."),
]
rows_html = "".join(f'<tr><td><b>{a}</b></td><td>{b_}</td></tr>' for a, b_ in rows)

pages.append(page(0, "Symbolism", "More readings, and what to avoid", f'''
<div class="row"><div class="col" style="flex:1.35"><h3>Further readings (proposed)</h3>
<table style="font-size:14px">{rows_html}</table></div>
<div class="col"><h3>Lean on these three</h3>
<p class="small">When the mark needs a short explanation, use <b>home</b> (the ground, the door, the roof), <b>source and signal</b> (the sun, the rays, the dish) and <b>growth</b> (the flower and the open circle). The rest are there to be found.</p>
<h3 style="margin-top:14px">Avoid</h3>
<p class="small"><b>An eye.</b> The round hole in a ring can read as an eye, and an eye reads as watching. Keep the hole plain. Never add a pupil, lid or lashes.</p>
<p class="small"><b>A saw blade as a threat.</b> If the sun spins in motion, keep it slow and soft. It should feel like a mechanism that works, not a blade that cuts.</p>
<h3 style="margin-top:14px">Motion</h3>
<p class="small">The rays turn about the center O. The earth and the horizon stay fixed. At rest, the sun returns to the 36.87° pose, where two tips sit exactly on the horizon. See the Motion page.</p></div></div>'''))


# motion
pages.append(page(0, "Motion", "A mechanism that works", f'''
<div class="row"><div class="col" style="flex:1.2">
<p>The mark moves the way the system works: steady, and in order. The earth and the horizon are fixed. Only the sun moves, and only about the shared center. Nothing bounces, flashes or spins fast.</p>
<table style="font-size:14px"><tr><th>Behaviour</th><th>What happens</th></tr>
<tr><td><b>Boot reveal</b><br>2.8 s, once</td><td>The horizon draws out from the center. The earth bands pop in, 40 ms apart, blue first. The sun rises from behind the horizon while the rays spin like a gear, then slow to a stop in the 36.87° pose. The wordmark wipes and fades in as the spin settles, its letters closing up from wide to normal spacing.</td></tr>
<tr><td><b>Working</b><br>loop</td><td>The earth stays still. The rays drift slowly about the center, {T['idle_deg_per_s']}° per second. When the work finishes, they ease forward to the next 45° step, so the mark rests in its normal pose and never turns backward.</td></tr>
<tr><td><b>Blueprint</b><br>1 s, once</td><td>For About screens. The fills wipe in from the left while thin dashed construction lines flash over the mark, then dissolve.</td></tr></table></div>
<div class="col"><h3>Rules</h3>
<p class="small"><b>Two easings.</b> A gentle ease-out, <code>{EASE}</code>, for the pop and the rise. A longer spin-down, <code>{SPIN_EASE}</code>, for the rays.</p>
<p class="small"><b>Rest pose.</b> Every animation ends on the 36.87° mark. Any 45° step looks the same, so the rays can stop at the next one.</p>
<p class="small"><b>Reduced motion.</b> Where the system asks for less motion, show the finished mark and do not animate.</p>
<p class="small"><b>Never fast.</b> The spin starts at a steady pace and slows to a stop. Its peak is about 600° a second, under two turns a second, so it reads as a gear and stays clear in 30 fps video.</p>
<h3 style="margin-top:12px">Files, in <code>motion/</code></h3>
<p class="small"><code>lockup-hero-light.svg</code>, <code>lockup-hero-dark.svg</code>, <code>mark-hero-*.svg</code>, <code>mark-idle.svg</code>, <code>mark-blueprint.svg</code>, <code>motion-demo.html</code>, and the 3-second bumper <code>dayside-bumper.mp4</code> (1280 × 720, 30 fps). The SVGs are CSS only, with no scripts.</p></div></div>'''))

# 3 construction sheet
pages.append(f'''<section class="page" style="padding:40px 72px"><div class="kicker">Construction</div>
<div class="row" style="margin-top:6px;gap:36px">
<div style="width:624px;height:584px;overflow:hidden;position:relative;border:1px solid #ddd6c6;flex:none">
<img src="{SHEET}" style="position:absolute;width:900px;left:-20px;top:-20px"></div>
<div class="col" style="padding-top:8px"><h2 style="font-size:32px">How to read the sheet</h2>
<p class="small"><b>Grid.</b> Fine lines are 1u. Strong lines are 5u. The hole radius is 5u.</p>
<p class="small"><b>Red dashed circles.</b> The five radii, all from one center: 5, 10, 15, 20 and 25u. The sun and the earth share them.</p>
<p class="small"><b>Dots on the outer circle.</b> The tips of the rays. Every tip lies on the 25u circle, at 0°, 45°, 90°, 135° and 180°.</p>
<p class="small"><b>Ringed dots.</b> The two tips that land exactly on the horizon.</p>
<p class="small"><b>The angle.</b> {b.TILT:.2f}°, from the 15 : 20 : 25 triangle. It is what puts those two tips on the horizon.</p>
<p class="small"><b>Dimensions.</b> Width and height are both 50u. The horizon gap is 1.25u. The ladder under the drawing lists each radius and the band between them.</p>
<p class="small">The numbers and rules are set out in full on the next page.</p></div></div>
<div class="foot"><span>{NAME} brand identity guide</span><span class="pn"></span></div></section>''')

# 4 specification
pages.append(page(4, "Construction", "The rules, in numbers", f'''
<div class="row"><div class="col"><table><tr><th>Band</th><th>Radius</th><th>Width</th><th>vs hole</th></tr>{band_rows}</table>
<p class="small" style="margin-top:12px">u is a unit of one fifth of the hole radius. Radii from the shared center are 5, 10, 15, 20 and 25, a 1:2:3:4:5 progression.</p></div>
<div class="col"><table>
<tr><td>Midpoint rule 1</td><td>The earth core edge (10u) falls on the middle of the yellow ring (5 to 15u).</td></tr>
<tr><td>Midpoint rule 2</td><td>The yellow ring's outer edge (15u) falls on the middle of the earth band (10 to 20u).</td></tr>
<tr><td>Rays</td><td>Eight, 45° apart. Width {b.WIDTH}u, length {b.LEN:.0f}u. Each runs from the hole radius to the ring radius and ends on the 25u circle.</td></tr>
<tr><td>Tilt</td><td>{b.TILT:.2f}°, from a 3-4-5 triangle (15 : 20 : 25). It puts two ray tips exactly on the horizon.</td></tr>
<tr><td>Corner radius</td><td>{b.CORNER}u, half a ray width.</td></tr>
<tr><td>Horizon gap</td><td>{b.GAP}u, one quarter of the hole radius.</td></tr>
<tr><td>Proportions</td><td>{int(b.D)}u × {int(b.D)}u, square. The mark fits a circle of radius 25u.</td></tr>
</table></div></div>'''))

# 5 clear space and size
pages.append(page(5, "Using the mark", "Clear space and minimum size", f'''
<div class="row"><div class="col"><p><b>Clear space</b> is 10u on every side, which is the thickness of the yellow ring and a fifth of the mark's width. Keep text, edges and other graphics out of it.</p>
<p><b>Minimum size.</b> The full-colour mark stays legible down to 24 px (about 6 mm in print). Under 24 px, use the notification icon described under Small icons. The horizontal lockup must not be set smaller than 24 px tall in the mark portion.</p></div>
<div class="col"><div style="position:relative;width:420px;height:420px;background:#fff;border:1px solid #ddd6c6;margin:0 auto">
<div style="position:absolute;left:70px;top:70px;width:280px;height:280px;outline:1.5px dashed #E11D48;"></div>
<img src="{MARK}" style="position:absolute;left:0;top:0;width:420px;opacity:0"><img src="{MARK}" style="position:absolute;left:70px;top:70px;width:280px">
<span style="position:absolute;left:8px;top:8px;font-size:12px;color:#E11D48;font-weight:700">Outer edge = 10u clear space. Dashed = mark bounds (50u).</span></div>
<div class="row" style="justify-content:center;margin-top:18px;gap:18px;align-items:flex-end">
{"".join(f'<div style="text-align:center;font-size:12px"><img src="{MARK}" width="{s}" style="display:block;margin:0 auto 4px"><span>{s}px</span></div>' for s in (96, 64, 48, 32, 24))}
</div></div></div>'''))

# 6 colour
pages.append(page(6, "Colour", "Seven colours", f'''
<div style="display:flex;gap:14px;margin-bottom:18px">{swatches}</div>
<p class="small">CMYK values are straight conversions from RGB. For print, convert with the printer's own colour profile and proof. The mark uses the five primaries only. Ink and Paper are for text and for the background behind the mark.</p>
<p class="small"><b>Approved backgrounds.</b> Two solid surfaces only: <b>Paper</b> (#FAF8F3, or pure white) and <b>Ink</b> (#1D1F1C). This covers the lockups, the mark, and profile images. Do not place the mark on Sun Red, Sun Yellow, Field Green, Sky Blue or on photographs.</p>'''))

# 7 typography
pages.append(page(7, "Type", "Wordmark and text", f'''
<div class="row"><div class="col"><p><b>Wordmark.</b> Gabarito ExtraBold (weight 800), outlined, in Ink or Paper. Use the supplied artwork only. Never retype it.</p>
<div class="tile" style="height:140px;background:#fff"><img src="{WORD}" style="width:480px"></div>
<p class="small" style="margin-top:14px">The outlines are drawn from Gabarito with its kerning applied. Gabarito's round O, round bowls and wide letters echo the circles in the mark.</p></div>
<div class="col"><p><b>Headings.</b> Gabarito, in ExtraBold or SemiBold.</p>
<div class="display" style="font-size:44px;font-weight:800;line-height:1.1">Dayside Station</div>
<div class="display" style="font-size:26px;font-weight:600;margin:6px 0 18px">Headings in ExtraBold or SemiBold</div>
<p><b>Body copy.</b> Roboto, in Regular for text and Medium for emphasis, set at 16 to 18 px with a line height of about 1.5.</p>
<div style="font-size:18px;line-height:1.5;max-width:44ch">Body copy is set in Roboto. It stays plain and neutral so the mark and the wordmark carry the character.</div>
<p class="small" style="margin-top:12px">Both fonts are open-licensed (SIL Open Font License). Gabarito ships in the branding folder with its licence.</p></div></div>'''))

# 8 lockups
STACK = "../logo-lockup-dayside-stacked.svg"
STACKL = "../logo-lockup-dayside-stacked-light.svg"
pages.append(f'''<section class="page"><div class="kicker">Logo</div><h2>Lockups and the mark</h2>
<div class="row"><div class="tile" style="flex:1;height:150px;background:{PAPER}"><img src="{LOCK}" style="width:400px"></div>
<div class="tile" style="flex:1;height:150px;background:{INK}"><img src="{LOCKL}" style="width:400px"></div></div>
<div class="row" style="margin-top:14px"><div class="tile" style="flex:1;height:150px;background:{PAPER}"><img src="{STACK}" style="width:300px"></div>
<div class="tile" style="flex:1;height:150px;background:{INK}"><img src="{STACKL}" style="width:300px"></div></div>
<div class="row" style="margin-top:14px"><div class="tile" style="width:150px;height:150px;background:{PAPER}"><img src="{MARK}" style="width:110px"></div>
<div class="tile" style="width:150px;height:150px;background:{INK}"><img src="{MARK}" style="width:110px"></div>
<div style="flex:1"><p class="small"><b>Horizontal</b> is the default. <b>Stacked</b> is for narrow or squarer spaces. In the stacked lockup the middle of the gap between the two lines sits exactly on the mark's horizon. Ink wordmark on light, Paper wordmark on dark. The mark alone may be used where the name appears nearby, such as profile images and app icons.</p>
<p class="small">Files: <code>logo-lockup-dayside.svg</code>, <code>-light.svg</code>, <code>logo-lockup-dayside-stacked.svg</code>, <code>-stacked-light.svg</code>, <code>logo-sun-earth-constructed-D.svg</code>.</p></div></div>
<div class="foot"><span>{NAME} brand identity guide</span><span class="pn"></span></div></section>''')

# 9 social
pages.append(page(9, "Profile images", "Square profile images", f'''
<div class="row"><div class="col"><p>Platforms usually crop a square upload to a circle. The mark fits a circle exactly, so it is never cut. Keep it at <b>83% of the width</b> (a 60u canvas), with a 5u clear ring to the crop edge. Smaller looks lost at 48 px. Larger feels cramped.</p>
<p>Always use a solid Paper or Ink background, not transparency. Platforms fill transparent pixels with white or black unpredictably.</p>
<p class="small">Files in <code>social/</code>: <code>profile-light-1024.png</code>, <code>profile-dark-1024.png</code> (and 400 px, plus SVG). Platform sizes change, so check each platform's current spec before uploading.</p></div>
<div class="col"><div class="row" style="gap:18px">
<div class="tile" style="border-radius:50%;width:240px;height:240px;overflow:hidden"><img src="../social/profile-light-1024.png" style="width:240px"></div>
<div class="tile" style="border-radius:50%;width:240px;height:240px;overflow:hidden"><img src="../social/profile-dark-1024.png" style="width:240px"></div></div>
<div class="row" style="margin-top:18px;gap:16px;align-items:center">
{"".join(f'<div style="border-radius:50%;width:{s}px;height:{s}px;overflow:hidden"><img src="../social/profile-light-1024.png" style="width:{s}px"></div>' for s in (110, 64, 48, 32))}
<div style="border-radius:22%;width:110px;height:110px;overflow:hidden"><img src="../social/profile-dark-1024.png" style="width:110px"></div>
</div></div></div>'''))

# 10 android
pages.append(page(10, "Small icons", "Notifications and Android Auto", f'''
<div class="row"><div class="col"><p>Android discards colour from status bar and Android Auto small icons and keeps only the alpha channel. Many devices do not show partial opacity as a tone, so the icon is strictly two-tone: a solid shape on transparent, shown as pure white on black or pure black on white. No grey.</p>
<p>The sun and the earth band are told apart by shape. The horizon gap is widened to 2.5u (the master mark uses 1.25u) so it stays a clean one-pixel gap at 24 px.</p>
<p class="small">Files in <code>android/</code>: <code>ic_stat_daylight.svg</code> and PNGs for mdpi to xxxhdpi in <code>android/res/</code> (24 to 96 px). Not yet tested on a device.</p></div>
<div class="col"><div class="row" style="gap:18px">
<div class="tile" style="width:200px;height:200px;background:#000"><img src="{MASK}" style="width:140px;height:140px;"></div>
<div class="tile" style="width:200px;height:200px;background:#fff"><img src="{MASK}" style="width:140px;height:140px;filter:invert(1);"></div></div>
<div class="row" style="margin-top:16px;gap:14px;align-items:flex-end">
{"".join(f'<div class="tile" style="padding:8px;background:#000"><img src="{MASK}" style="width:{s}px;height:{s}px;"></div>' for s in (96, 72, 48, 36, 24))}</div></div></div>'''))

# 11 misuse
def dont(style, label):
    return (f'<div class="dont"><div class="tile" style="height:170px;background:#fff;overflow:hidden">'
            f'<img src="{MARK}" style="width:120px;{style}"></div><span class="x">×</span><div class="cap">{label}</div></div>')

pages.append(page(11, "Using the mark", "Please do not", f'''
<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:20px">
{dont("transform:scaleX(1.45)", "Stretch or squash")}
{dont("transform:rotate(25deg)", "Rotate")}
{dont("filter:hue-rotate(120deg)", "Recolour")}
{dont("filter:grayscale(1) contrast(.6);opacity:.7", "Fade or desaturate")}
{dont("filter:drop-shadow(6px 8px 6px rgba(0,0,0,.5))", "Add shadows or effects")}
<div class="dont"><div class="tile" style="height:170px;background:#E4481C"><img src="{MARK}" style="width:120px"></div><span class="x">×</span><div class="cap">Use on a brand colour</div></div>
<div class="dont"><div class="tile" style="height:170px;background:#fff;overflow:hidden"><img src="{MARK}" style="width:240px;margin-top:80px"></div><span class="x">×</span><div class="cap">Crop the mark</div></div>
<div class="dont"><div class="tile" style="height:170px;background:#fff;gap:6px"><img src="{MARK}" width="64"><span style="font-family:Georgia,serif;font-size:26px">Dayside Station</span></div><span class="x">×</span><div class="cap">Retype the name in another font</div></div>
</div>'''))

# 12 files
pages.append(page(12, "Assets", "Where the files are", '''
<table><tr><th>Use</th><th>File</th></tr>
<tr><td>Mark, full colour</td><td><code>logo-sun-earth-constructed-D.svg</code></td></tr>
<tr><td>Lockups, wordmark</td><td><code>logo-lockup-dayside.svg</code>, <code>logo-lockup-dayside-light.svg</code>, <code>logo-lockup-dayside-stacked.svg</code>, <code>logo-lockup-dayside-stacked-light.svg</code>, <code>logo-wordmark-dayside.svg</code></td></tr>
<tr><td>Profile images</td><td><code>social/profile-light-1024.png</code>, <code>social/profile-dark-1024.png</code></td></tr>
<tr><td>Motion</td><td><code>motion/lockup-hero-light.svg</code>, <code>motion/lockup-hero-dark.svg</code>, <code>motion/mark-idle.svg</code>, <code>motion/mark-blueprint.svg</code>, <code>motion/dayside-bumper.mp4</code></td></tr>
<tr><td>Notification icons</td><td><code>android/ic_stat_daylight.svg</code>, <code>android/res/drawable-*/ic_stat_daylight.png</code></td></tr>
<tr><td>Construction sheet</td><td><code>logo-construction-sheet-D.svg</code>, <code>logo-construction.html</code></td></tr>
<tr><td>Generators</td><td><code>construction/build.py</code>, <code>wordmark.py</code>, <code>social.py</code>, <code>android.py</code>, <code>html.py</code>, <code>motion.py</code>, <code>bumper.py</code>, <code>brand-guide/guide.py</code></td></tr>
</table>
<p class="small" style="margin-top:14px">All paths are under <code>__docs/assets/branding/</code>.</p>'''))

html = f'<!doctype html><html lang="en"><head><meta charset="utf-8"><title>{NAME} brand identity guide</title><style>{CSS}</style></head><body>{"".join(pages)}</body></html>'
hp = os.path.join(HERE, "guide.html")
open(hp, "w").write(html)

import time
_start = time.time()
if os.path.exists(PDF):
    os.remove(PDF)
# Headless Chrome sometimes exits non-zero after it has already written the PDF
# (its teardown watchdog), so judge success by the file, not the exit status.
subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--no-pdf-header-footer",
                f"--print-to-pdf={PDF}", "file://" + hp],
               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)
if not (os.path.exists(PDF) and os.path.getmtime(PDF) >= _start and os.path.getsize(PDF) > 10000):
    sys.exit("PDF was not written")
print("wrote", PDF)
