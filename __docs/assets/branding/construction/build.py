#!/usr/bin/env python3
"""Build the constructed sun-earth mark and its construction sheet.

Usage:  python3 build.py A     (radii 5, 10, 13, 15, 23: the working copy, made concentric)
        python3 build.py B     (radii 5, 8, 13, 21: Fibonacci, every band is 5u or 8u)
        python3 build.py D     (radii 5, 10, 15, 20, 25 = 1:2:3:4:5, midpoint rules)
        python3 build.py C     (radii 5, 10, 15, 25 = 1:2:3:5, ray is a 3-4-5 triangle)

Everything derives from the parameters. 1u = hole radius / 5.
The sun and the earth share one centre O. The sun is the full upper half-disc.
The earth is the disc about O, cut off above the horizon gap.

Outputs (in the folder above this script):
  logo-sun-earth-constructed-<P>.svg
  logo-construction-sheet-<P>.svg
"""
import math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.dirname(HERE)
PRESET = (sys.argv[1] if len(sys.argv) > 1 else "A").upper()

# old working copy, measured, in px at 512 (for the change table)
OLD = dict(hole=51.1, ring=131.4, length=189.8, corner=39.75, gap=14.0,
           core=100.0, green=150.0, blue=230.0, tilt=34.70, px_per_u=10.0)

if PRESET == "A":
    HOLE, RING, BLUE, GREEN, CORE, GAP, CORNER = 5, 13, 23, 15, 10, 1.5, 4
elif PRESET == "B":
    HOLE, RING, BLUE, GREEN, CORE, GAP, CORNER = 5, 13, 21, 13, 8, 1.0, 4
elif PRESET == "D":  # radii 1:2:3:4:5, each circle on the midpoint of the band beside it
    HOLE, RING, BLUE, GREEN, CORE, GAP, CORNER = 5, 15, 25, 20, 10, 1.25, 5
else:  # C: radii 1:2:3:5, ray 3-4-5 triangle (scaled by 5)
    HOLE, RING, BLUE, GREEN, CORE, GAP, CORNER = 5, 15, 25, 15, 10, 1.25, 5
RAYS = 8
STEP = 360 / RAYS

WIDTH = RING - HOLE
LEN = math.sqrt(BLUE**2 - RING**2)           # every ray vertex lies on r = BLUE
TILT = math.degrees(math.atan(RING / LEN))   # puts two vertices on the horizon
D = 2 * BLUE
PXU = 460 / D                                # mark fills 460 px of the 512 canvas

C_RAY, C_RING = "#E4481C", "#FFAE1A"
C_BLUE, C_GREEN, C_CORE = "#8FCDF4", "#2F8A4E", "#1E6B3A"


def f(x):
    return ("%.3f" % x).rstrip("0").rstrip(".")


def rot(p, deg):
    a = math.radians(deg)
    return (p[0] * math.cos(a) - p[1] * math.sin(a),
            p[0] * math.sin(a) + p[1] * math.cos(a))


def ray_path():
    return (f"M{HOLE},0 L{RING},0 L{RING},{f(LEN)} L{HOLE+CORNER},{f(LEN)} "
            f"A{CORNER},{CORNER} 0 0 1 {HOLE},{f(LEN-CORNER)} Z")


def ray_outline(deg, n=24):
    pts = [(HOLE, 0), (RING, 0), (RING, LEN), (HOLE + CORNER, LEN)]
    cx, cy = HOLE + CORNER, LEN - CORNER
    for i in range(n + 1):
        a = math.radians(90 + 90 * i / n)
        pts.append((cx + CORNER * math.cos(a), cy + CORNER * math.sin(a)))
    return [rot(p, deg) for p in pts]


ray_angles = [k * STEP + TILT for k in range(RAYS)]
apex = max(-y for a in ray_angles for (_, y) in ray_outline(a))
apex_a = [a for a in ray_angles if abs(rot((RING, LEN), a)[0]) < 1e-6 and rot((RING, LEN), a)[1] < 0][0]
EARTH_CHORD = lambda r: math.sqrt(r * r - GAP * GAP)


def disc(r, fill):
    return (f'<path d="M{-r},0 a{r},{r} 0 1 0 {2*r},0 a{r},{r} 0 1 0 {-2*r},0 Z" fill="{fill}"/>')


def mark_body():
    rays = "".join(
        f'<path d="{ray_path()}" fill="{C_RAY}" transform="rotate({f(a)})"/>'
        for a in ray_angles)
    ring = (f'<path fill-rule="evenodd" fill="{C_RING}" d="M{-RING},0 a{RING},{RING} 0 1 0 {2*RING},0 '
            f'a{RING},{RING} 0 1 0 {-2*RING},0 Z M{-HOLE},0 a{HOLE},{HOLE} 0 1 0 {2*HOLE},0 '
            f'a{HOLE},{HOLE} 0 1 0 {-2*HOLE},0 Z"/>')
    sun = f'<g clip-path="url(#sun)">{rays}{ring}</g>'
    layers = disc(BLUE, C_BLUE) + disc(GREEN, C_GREEN) + disc(CORE, C_CORE)
    earth = f'<g clip-path="url(#earth)">{layers}</g>'
    return sun + earth


DEFS = (f'<defs><clipPath id="sun"><rect x="-60" y="-60" width="120" height="60"/></clipPath>'
        f'<clipPath id="earth"><rect x="-60" y="{GAP}" width="120" height="60"/></clipPath></defs>')


def write_mark():
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">'
           f'{DEFS}<g transform="translate(256,256) scale({f(PXU)})">{mark_body()}</g></svg>\n')
    open(os.path.join(OUT, f"logo-sun-earth-constructed-{PRESET}.svg"), "w").write(svg)


# ---------------------------------------------------------------------------
# Construction sheet
# ---------------------------------------------------------------------------
SHEET_W, SHEET_H = 1800, 1240
S = 880 / (2 * (BLUE + 7.5))      # sheet px per u, leaves room for dimensions
OX, OY = 660, 668
RED = "#E11D48"
INK = "#1f2933"
FONT = "font-family=\"'Roboto Condensed','Helvetica Neue',Arial,sans-serif\""


def X(u):
    return OX + u * S


def Y(u):
    return OY + u * S


def line(x1, y1, x2, y2, stroke=RED, w=1.2, dash=None):
    d = f' stroke-dasharray="{dash}"' if dash else ""
    return (f'<line x1="{f(X(x1))}" y1="{f(Y(y1))}" x2="{f(X(x2))}" y2="{f(Y(y2))}" '
            f'stroke="{stroke}" stroke-width="{w}"{d}/>')


def circle(r, stroke=RED, w=1.4, dash="6 5"):
    return (f'<circle cx="{f(X(0))}" cy="{f(Y(0))}" r="{f(r*S)}" fill="none" '
            f'stroke="{stroke}" stroke-width="{w}" stroke-dasharray="{dash}"/>')


def text(x, y, s, size=15, anchor="start", fill=INK, weight=400, px=False):
    xx, yy = (x, y) if px else (X(x), Y(y))
    return (f'<text x="{f(xx)}" y="{f(yy)}" font-size="{size}" text-anchor="{anchor}" '
            f'fill="{fill}" font-weight="{weight}" {FONT}>{s}</text>')


def dot(x, y, r=4.5, fill=RED):
    return f'<circle cx="{f(X(x))}" cy="{f(Y(y))}" r="{r}" fill="{fill}"/>'


def dim_h(x1, x2, y, label, color=INK, dy=-.45):
    return "".join([line(x1, y, x2, y, color, 1.2),
                    line(x1, y - .35, x1, y + .35, color, 1.2),
                    line(x2, y - .35, x2, y + .35, color, 1.2),
                    text((x1 + x2) / 2, y + dy, label, 15, "middle", color, 600)])


def dim_v(x, y1, y2, label, side=1, color=INK):
    return "".join([line(x, y1, x, y2, color, 1.2),
                    line(x - .35, y1, x + .35, y1, color, 1.2),
                    line(x - .35, y2, x + .35, y2, color, 1.2),
                    text(x + .55 * side, (y1 + y2) / 2 + .25, label, 15,
                         "start" if side > 0 else "end", color, 600)])


def sheet():
    p = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {SHEET_W} {SHEET_H}" '
         f'width="{SHEET_W}" height="{SHEET_H}">{DEFS}',
         f'<rect width="{SHEET_W}" height="{SHEET_H}" fill="#f4f1ea"/>']
    fx0, fy0, fx1, fy1 = 40, 130, 1280, 1200
    p.append(f'<rect x="{fx0}" y="{fy0}" width="{fx1-fx0}" height="{fy1-fy0}" fill="#fbfaf6" stroke="{INK}" stroke-width="2"/>')
    p.append(f'<clipPath id="frame"><rect x="{fx0}" y="{fy0}" width="{fx1-fx0}" height="{fy1-fy0}"/></clipPath>')
    g = ['<g clip-path="url(#frame)">']
    for i in range(-60, 61):
        w, c = (1.0, "#d6a5ad") if i % 5 == 0 else (0.45, "#e8dede")
        g.append(line(i, -60, i, 60, c, w))
        g.append(line(-60, i, 60, i, c, w))
    g.append(f'<g transform="translate({OX},{OY}) scale({f(S)})" opacity=".32">{mark_body()}</g>')
    # axes, horizon, earth top
    g.append(line(0, -BLUE - 4, 0, BLUE + 4, RED, 1.2, "10 4 2 4"))
    g.append(line(-BLUE - 4, 0, BLUE + 4, 0, RED, 1.2, "10 4 2 4"))
    g.append(line(-BLUE - 4, GAP, BLUE + 4, GAP, RED, 1, "3 4"))
    # concentric construction circles (sun and earth share centre O)
    radii = sorted({HOLE, CORE, RING, GREEN, BLUE})
    for r in radii:
        g.append(circle(r))
    # ray vertices on the outer circle
    for a in ray_angles:
        v = rot((RING, LEN), a)
        if v[1] <= 1e-6:
            g.append(dot(v[0], v[1], 4.2))
            if abs(v[1]) < 1e-6:
                g.append(f'<circle cx="{f(X(v[0]))}" cy="{f(Y(v[1]))}" r="11" fill="none" stroke="{RED}" stroke-width="2"/>')
    # midpoint rules at the horizon
    for sx in (-1, 1):
        for xr, col in ((CORE, "#0f4b28"), (RING, "#b45309")):
            g.append(dot(sx * xr, 0, 3.6, col))
    # 45 degree spokes through the visible vertices
    for k in range(1, 4):
        a = math.radians(k * 45)
        g.append(line(0, 0, BLUE * math.cos(a), -BLUE * math.sin(a), RED, .8, "2 4"))
        g.append(line(0, 0, -BLUE * math.cos(a), -BLUE * math.sin(a), RED, .8, "2 4"))
    # tilt: apex vertex direction (vertical) vs the apex ray's own axis
    ax = rot((0, 1), apex_a)
    ex = (ax[0] * (BLUE - 6), ax[1] * (BLUE - 6))
    g.append(line(0, 0, ex[0], ex[1], INK, 1.4))
    ang0 = math.atan2(-1, 0)
    ang1 = math.atan2(ax[1], ax[0])
    rr = 9
    sweep = 1 if ax[0] > 0 else 0
    g.append(f'<path d="M{f(X(0))},{f(Y(-rr))} A{f(rr*S)},{f(rr*S)} 0 0 {sweep} '
             f'{f(X(rr*ax[0]))},{f(Y(rr*ax[1]))}" fill="none" stroke="{INK}" stroke-width="1.6"/>')
    g.append(text(3.2 * (1 if ax[0] > 0 else -1), -rr - .8, f"{TILT:.2f}°", 16, "middle", INK, 700))
    # dimensions
    g.append(dim_h(-BLUE, BLUE, BLUE + 3.2, f"D = {int(D)}u"))
    g.append(dim_h(-RING, RING, -BLUE - 2.2, f"ring Ø {2*RING}u"))
    g.append(dim_v(BLUE + 3.0, -BLUE, 0, f"apex {BLUE}u", 1))
    g.append(dim_v(BLUE + 3.0, 0, GAP, f"gap {GAP}u", 1))
    g.append(dim_v(-BLUE - 3.0, -BLUE, BLUE, f"H = {int(D)}u", -1))
    # radial ladder along the horizontal axis, below the earth
    ly = BLUE + 5.6
    marks = [0] + radii
    g.append(line(0, ly, BLUE, ly, INK, 1.2))
    for m in marks:
        g.append(line(m, ly - .35, m, ly + .35, INK, 1.2))
        g.append(text(m, ly + 1.5, f"{m}", 13, "middle", INK, 600))
    for a_, b_ in zip(marks, marks[1:]):
        g.append(text((a_ + b_) / 2, ly - .6, f"{b_-a_}", 13, "middle", RED, 700))
    g.append(text(-1, ly + .3, "radii from O", 13, "end", INK, 600))
    # callouts
    for r, lab, ang, col in ((HOLE, "hole", 62, RED), (RING, "ring", 62, RED), (BLUE, "r " + str(BLUE), 28, RED)):
        a = math.radians(ang)
        g.append(text(r * math.cos(a) + .3, -r * math.sin(a), f"r {r}" if r != BLUE else lab, 14, "start", col, 700))
    g.append(text(2.0, CORE - .5 + GAP, f"r {CORE}", 14, "start", "#0f4b28", 700))
    if GREEN != RING:
        g.append(text(2.0, GREEN - .5 + GAP, f"r {GREEN}", 14, "start", "#0f4b28", 700))
    g.append(text(-RING - .4, -.5, "horizon", 13, "end", RED, 600))
    g.append(text(-RING - .4, GAP + 1.1, "earth top", 13, "end", RED, 600))
    g.append("</g>")
    p.append("".join(g))

    # title block
    p.append(f'<rect x="{fx0}" y="40" width="{fx1-fx0}" height="70" fill="none" stroke="{INK}" stroke-width="2"/>')
    p.append(text(60, 85, "Dayside Station", 30, "start", INK, 700, True))
    p.append(text(60, 105, f"Sun and earth mark. Construction sheet, system {PRESET}.", 16, "start", INK, 400, True))
    p.append(text(fx1 - 20, 85, "1u = hole radius / 5", 16, "end", INK, 600, True))
    p.append(text(fx1 - 20, 105, f"512 px canvas: 1u = {PXU:.2f} px", 16, "end", INK, 400, True))

    px = 1320
    p.append(f'<rect x="{px}" y="130" width="{SHEET_W-px-40}" height="{fy1-130}" fill="#fbfaf6" stroke="{INK}" stroke-width="2"/>')
    y = [170]

    def row(s, size=15, w=400, fill=INK, dy=21.5):
        p.append(text(px + 24, y[0], s, size, "start", fill, w, True))
        y[0] += dy

    def gap_(n=12):
        y[0] += n

    row("RULES", 18, 700, dy=28)
    for r_ in [
        f"1. One centre O. The sun is the full upper half-disc.",
        f"    The earth is the disc about O, cut off {GAP}u below the horizon.",
        f"2. Hole r = {HOLE}u. Ring r = {RING}u. Ring thickness {WIDTH}u.",
        f"3. Ray width = ring thickness = {WIDTH}u. Ray runs from the hole",
        f"    radius to the ring radius.",
        f"4. Ray length = √({BLUE}² − {RING}²) = {LEN:.2f}u, so every ray",
        f"    vertex lies on the outer circle r = {BLUE}u.",
        f"5. Earth outer r = {BLUE}u, the same circle.",
        f"6. Earth radii {CORE} and {GREEN}u. Blue band {BLUE-GREEN}u.",
        f"7. Corner radius {CORNER}u = half the ray width.",
        f"8. Tilt = atan({RING} / {LEN:.2f}) = {TILT:.2f}°. Vertices fall at",
        f"    0, 45, 90, 135, 180°. The 0° and 180° ones land on the",
        f"    horizon, the 90° one is the apex.",
    ]:
        row(r_)
    gap_()
    row("RADIAL BANDS", 18, 700, dy=30)
    bands = [("sun hole", HOLE), ("sun ring", RING - HOLE),
             ("earth core", CORE), ("earth light green", GREEN - CORE), ("earth blue", BLUE - GREEN)]
    for n, w_ in bands:
        row(f"{n:<18} {w_:>3}u   {100*w_/BLUE:5.1f}% of R   {w_/HOLE:4.2f} × hole")
    gap_(6)
    row("RATIOS", 18, 700, dy=30)
    lg, bl = GREEN - CORE, BLUE - GREEN
    row(f"light green : blue band      {lg} : {bl}   = {lg/bl:.3f}")
    row(f"light green : hole radius     {lg} : {HOLE}   = {lg/HOLE:.3f}")
    row(f"blue band : ring thickness   {bl} : {WIDTH}   = {bl/WIDTH:.3f}")
    row(f"core : hole radius           {CORE} : {HOLE}   = {CORE/HOLE:.3f}")
    mid_core = (HOLE + RING) / 2
    mid_lg = (CORE + GREEN) / 2
    ok = (CORE == mid_core and RING == mid_lg) or GREEN == RING
    row(f"green r : ring r             {GREEN} : {RING}  = {GREEN/RING:.3f}"
        + ("" if ok else "   near miss"), fill=INK if ok else RED)
    row(f"outer R : ring r             {BLUE} : {RING}  = {BLUE/RING:.3f}")
    gap_(6)
    row("MIDPOINT RULES (at the horizon)", 18, 700, dy=30)
    mc, ml = (HOLE + RING) / 2, (CORE + GREEN) / 2
    row(f"yellow ring spans {HOLE} to {RING}, midpoint {mc:g}. Core r = {CORE}  " + ("OK" if CORE == mc else "no"),
        fill=INK if CORE == mc else RED)
    row(f"light green spans {CORE} to {GREEN}, midpoint {ml:g}. Ring outer = {RING}  " + ("OK" if RING == ml else "no"),
        fill=INK if RING == ml else RED)
    gap_()
    row("PROPORTIONS", 18, 700, dy=30)
    row(f"Width D = {int(D)}u. Height H = {int(D)}u. The mark is square.")
    row(f"Apex above horizon = {BLUE}u (50% of H)")
    row(f"Ray length / ray width = {LEN/WIDTH:.2f}")
    gap_()
    row("CHANGE FROM THE WORKING COPY (px at 512)", 17, 700, dy=28)
    new = dict(hole=HOLE * PXU, ring=RING * PXU, length=LEN * PXU, corner=CORNER * PXU, gap=GAP * PXU,
               core=CORE * PXU, green=GREEN * PXU, blue=BLUE * PXU)
    for k, label in (("hole", "hole r"), ("ring", "ring r"), ("length", "ray length"), ("corner", "corner r"),
                     ("gap", "gap"), ("core", "core r"), ("green", "green r"), ("blue", "blue r")):
        row(f"{label:<11} {OLD[k]:>6.1f} → {new[k]:>6.1f}   ({new[k]-OLD[k]:+.1f})", 14, dy=19)
    row(f"{'tilt °':<11} {OLD['tilt']:>6.2f} → {TILT:>6.2f}", 14, dy=19)
    p.append("</svg>")
    return "".join(p)


if __name__ == "__main__":
    write_mark()
    open(os.path.join(OUT, f"logo-construction-sheet-{PRESET}.svg"), "w").write(sheet())
    print(f"{PRESET}: LEN={LEN:.4f} TILT={TILT:.4f} D={D} px/u={PXU:.3f}")
