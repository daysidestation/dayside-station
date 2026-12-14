#!/usr/bin/env python3
"""Motion versions of the Dayside Station mark (system D).

Every animation is plain CSS inside the SVG, so it runs with no scripts. One source of truth
for timing and easing lives in this file. The rest pose is the base style, so
prefers-reduced-motion simply turns the animations off and shows the finished mark.

Outputs go in ../motion/:
  mark-hero-light.svg, mark-hero-dark.svg           mark only, boot reveal, plays once
  lockup-hero-light.svg, lockup-hero-dark.svg       horizontal lockup, boot reveal, plays once
  mark-idle.svg                                     slow loop for syncing and indexing
  mark-blueprint.svg                                construction lines flash while the fills wipe in
  motion-demo.html                                  all of them, with replay and a snap-to-rest button
  bumper.html                                       frame page used to render the video (see bumper.py)
"""
import json, math, os, re, sys

sys.argv = ["build.py", "D"]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build as b  # noqa: E402

ROOT = b.OUT
OUT = os.path.join(ROOT, "motion")
os.makedirs(OUT, exist_ok=True)

INK, PAPER = "#1D1F1C", "#FAF8F3"
EASE = "cubic-bezier(0.22, 1, 0.36, 1)"      # gentle ease-out for the pop and the rise
SPIN_EASE_PTS = (0.2, 0.4, 0.3, 1)            # spin-down: starts at a steady pace, then slows to a stop
SPIN_EASE = "cubic-bezier(%g, %g, %g, %g)" % SPIN_EASE_PTS
CONSTRUCT = "#E11D48"                         # construction line colour (as on the sheet)

# ---- timeline (seconds). Edit here, everything follows -----------------------
T = dict(
    hz_draw=(0.00, 0.30),         # horizon line draws out from the centre
    hz_fade=(0.90, 0.30),         # then dissolves into the gap
    earth=((0.20, 0.50), (0.24, 0.50), (0.28, 0.50)),   # blue, light green, core; 40 ms apart
    sun_rise=(0.40, 0.80),        # ring rises from behind the horizon
    rays_turn=(0.40, 2.40),       # rays spin like a gear, then slow to a stop on the 36.87 degree pose
    spin_deg=630,                 # 1.75 turns (a multiple of 45, so it ends on the same pose)
    wordmark=(1.50, 0.90),        # lockup only: wipe in, fade in and tighten the letter spacing
    tracking=0.12,                # letters start this much wider apart (12% of the word) and close up
    idle_deg_per_s=5,             # slow clockwork drift
    bp_wipe=(0.00, 0.50),         # blueprint: fills wipe in
    bp_lines=(0.15, 0.90),        # blueprint: construction lines flash and dissolve
)

def bezier_peak_slope(x1, y1, x2, y2, n=2000):
    """Largest slope dy/dx of a CSS cubic-bezier curve."""
    def pt(t):
        u = 1 - t
        return (3*u*u*t*x1 + 3*u*t*t*x2 + t**3, 3*u*u*t*y1 + 3*u*t*t*y2 + t**3)
    best, prev = 0.0, pt(0)
    for i in range(1, n + 1):
        cur = pt(i / n)
        if cur[0] > prev[0]:
            best = max(best, (cur[1] - prev[1]) / (cur[0] - prev[0]))
        prev = cur
    return best


SPIN_PEAK_DPS = bezier_peak_slope(*SPIN_EASE_PTS) * T["spin_deg"] / T["rays_turn"][1]
# At 30 fps the rays (45 degree symmetry) alias into a stall or a reverse once a frame step passes about 22 degrees.
assert SPIN_PEAK_DPS <= 650, f"spin too fast for 30 fps video: {SPIN_PEAK_DPS:.0f} deg/s"

# lockup geometry (matches logo-lockup-dayside.svg)
PAD, MARK_H = 22, 479.25
LOCK_SCALE = MARK_H / 460 * b.PXU            # lockup px per u
LOCK_CX = LOCK_CY = PAD + MARK_H / 2


def f(x):
    return b.f(x)


def ray_paths(cls=""):
    return "".join(f'<path d="{b.ray_path()}" fill="{b.C_RAY}" transform="rotate({f(a)})"/>' for a in b.ray_angles)


def ring_path():
    return (f'<path fill-rule="evenodd" fill="{b.C_RING}" d="M{-b.RING},0 a{b.RING},{b.RING} 0 1 0 {2*b.RING},0 '
            f'a{b.RING},{b.RING} 0 1 0 {-2*b.RING},0 Z M{-b.HOLE},0 a{b.HOLE},{b.HOLE} 0 1 0 {2*b.HOLE},0 '
            f'a{b.HOLE},{b.HOLE} 0 1 0 {-2*b.HOLE},0 Z"/>')


def disc(r, fill, cls):
    return (f'<path class="{cls}" d="M{-r},0 a{r},{r} 0 1 0 {2*r},0 a{r},{r} 0 1 0 {-2*r},0 Z" fill="{fill}"/>')


def mark_group(uid, hz_color, with_hz=True):
    """The mark in local units, centre O at (0,0). Parts are grouped so CSS can move them."""
    clips = (f'<clipPath id="{uid}-sun"><rect x="-60" y="-60" width="120" height="60"/></clipPath>'
             f'<clipPath id="{uid}-earth"><rect x="-60" y="{b.GAP}" width="120" height="60"/></clipPath>')
    earth = (f'<g id="{uid}-earth-basin" clip-path="url(#{uid}-earth)">'
             f'{disc(b.BLUE, b.C_BLUE, "d1")}{disc(b.GREEN, b.C_GREEN, "d2")}{disc(b.CORE, b.C_CORE, "d3")}</g>')
    sun = (f'<g id="{uid}-sun" clip-path="url(#{uid}-sun)"><g class="rise"><g class="rays">{ray_paths()}</g>'
           f'<g class="ring">{ring_path()}</g></g></g>')
    y = b.GAP / 2
    hz = ""
    if with_hz:
        hz = (f'<g class="hz" stroke="{hz_color}" stroke-width="0.4" stroke-linecap="round" fill="none">'
              f'<line x1="0" y1="{y}" x2="-{b.BLUE}" y2="{y}" pathLength="1"/>'
              f'<line x1="0" y1="{y}" x2="{b.BLUE}" y2="{y}" pathLength="1"/></g>')
    return clips, earth + sun + hz


def css_common(uid):
    s = f"#{uid}"
    return (f"{s} *{{transform-origin:0 0}}"
            f"{s} .d1,{s} .d2,{s} .d3,{s} .rise,{s} .rays,{s} .hz line{{transform-box:view-box}}")


def css_hero(uid, lockup):
    s = f"#{uid}"
    d = T["earth"]
    css = css_common(uid) + f"""
{s} .hz{{opacity:0}}
{s} .hz line{{stroke-dasharray:1;stroke-dashoffset:0}}
{s} .hz{{animation:{uid}-hzd {T['hz_draw'][1]}s {EASE} {T['hz_draw'][0]}s both,{uid}-hzf {T['hz_fade'][1]}s linear {T['hz_fade'][0]}s forwards}}
@keyframes {uid}-hzd{{from{{opacity:1}}to{{opacity:1}}}}
@keyframes {uid}-hzf{{from{{opacity:1}}to{{opacity:0}}}}
{s} .hz line{{animation:{uid}-hzl {T['hz_draw'][1]}s {EASE} {T['hz_draw'][0]}s both}}
@keyframes {uid}-hzl{{from{{stroke-dashoffset:1}}to{{stroke-dashoffset:0}}}}
{s} .d1{{animation:{uid}-grow {d[0][1]}s {EASE} {d[0][0]}s both}}
{s} .d2{{animation:{uid}-grow {d[1][1]}s {EASE} {d[1][0]}s both}}
{s} .d3{{animation:{uid}-grow {d[2][1]}s {EASE} {d[2][0]}s both}}
@keyframes {uid}-grow{{from{{transform:scale(0)}}to{{transform:scale(1)}}}}
{s} .rise{{animation:{uid}-rise {T['sun_rise'][1]}s {EASE} {T['sun_rise'][0]}s both}}
@keyframes {uid}-rise{{from{{transform:translateY(27px)}}to{{transform:translateY(0)}}}}
{s} .rays{{animation:{uid}-turn {T['rays_turn'][1]}s {SPIN_EASE} {T['rays_turn'][0]}s both}}
@keyframes {uid}-turn{{from{{transform:rotate(-{T['spin_deg']}deg)}}to{{transform:rotate(0)}}}}
"""
    if lockup:
        w = T["wordmark"]
        css += f"""
{s} .wm{{animation:{uid}-wmfade {w[1]}s {EASE} {w[0]}s both}}
@keyframes {uid}-wmfade{{from{{opacity:0}}to{{opacity:1}}}}
{s} .lt{{animation:{uid}-track {w[1]}s {EASE} {w[0]}s both}}
@keyframes {uid}-track{{from{{transform:translateX(var(--dx))}}to{{transform:translateX(0)}}}}
{s} .wmclip rect{{transform-box:fill-box;transform-origin:0 50%;animation:{uid}-wipe {w[1]}s {EASE} {w[0]}s both}}
@keyframes {uid}-wipe{{from{{transform:scaleX(0)}}to{{transform:scaleX(1)}}}}
"""
    css += f"@media (prefers-reduced-motion:reduce){{{s} *{{animation:none!important}}}}"
    return css


def lockup_wordmark():
    src = open(os.path.join(ROOT, "logo-lockup-dayside.svg")).read()
    m = re.search(r'<path transform="translate\(([\d.]+),([\d.]+)\)" d="([^"]+)"', src)
    tx, ty, d = float(m.group(1)), float(m.group(2)), m.group(3)
    vb = re.search(r'viewBox="0 0 ([\d.]+) ([\d.]+)"', src)
    return tx, ty, d, float(vb.group(1)), float(vb.group(2))


def svg_mark_hero(theme, uid="m"):
    ink = INK if theme == "light" else PAPER
    clips, body = mark_group(uid, ink)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-28 -28 56 56" width="512" height="512" id="{uid}">'
            f'<title>Dayside Station</title><defs>{clips}</defs><style>{css_hero(uid, False)}</style>{body}</svg>\n')


def wordmark_letters():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "wordmark-letters.json")
    return json.load(open(path))["letters"]


def svg_lockup_hero(theme, uid="l"):
    ink = INK if theme == "light" else PAPER
    tx, ty, d, W, H = lockup_wordmark()
    clips, body = mark_group(uid, ink)
    letters = wordmark_letters()
    word_w = W - tx - PAD                       # width of the finished wordmark
    wm_clip = (f'<clipPath id="{uid}-wm" class="wmclip"><rect x="{tx - 30:.1f}" y="-200" width="{word_w * (1 + T["tracking"]) + 120:.1f}" height="{H + 400}"/></clipPath>')
    # each letter starts displaced to the right in proportion to its position, so the spacing opens up from the left
    glyphs = "".join(
        f'<g class="lt" style="--dx:{L["x"] * T["tracking"]:.1f}px"><path transform="translate({tx + L["x"]:.2f},{ty})" d="{L["d"]}" fill="{ink}"/></g>'
        for L in letters)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W:.0f}" height="{H:.0f}" id="{uid}" style="overflow:visible">'
            f'<title>Dayside Station</title><defs>{clips}{wm_clip}</defs><style>{css_hero(uid, True)}</style>'
            f'<g transform="translate({LOCK_CX},{LOCK_CY}) scale({f(LOCK_SCALE)})">{body}</g>'
            f'<g clip-path="url(#{uid}-wm)"><g class="wm">{glyphs}</g></g></svg>\n')


def svg_idle(uid="i"):
    clips, body = mark_group(uid, INK, with_hz=False)
    period = 360 / T["idle_deg_per_s"]
    s = f"#{uid}"
    css = (css_common(uid) +
           f"{s} .rays{{animation:{uid}-spin {period:g}s linear infinite}}"
           f"@keyframes {uid}-spin{{from{{transform:rotate(0)}}to{{transform:rotate(360deg)}}}}"
           f"@media (prefers-reduced-motion:reduce){{{s} *{{animation:none!important}}}}")
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-28 -28 56 56" width="512" height="512" id="{uid}">'
            f'<title>Dayside Station, working</title><defs>{clips}</defs><style>{css}</style>{body}</svg>\n')


def svg_blueprint(uid="b"):
    clips, body = mark_group(uid, INK, with_hz=False)
    ax = b.ray_angles
    # the apex ray's axis (as on the construction sheet) and its tilt
    apex = [a for a in ax if abs(b.rot((b.RING, b.LEN), a)[0]) < 1e-6 and b.rot((b.RING, b.LEN), a)[1] < 0][0]
    vx, vy = b.rot((0, 1), apex)
    lines = (
        f'<g class="bp" fill="none" stroke="{CONSTRUCT}" stroke-width="0.25" stroke-dasharray="1 0.8">'
        f'<circle r="{b.BLUE}" pathLength="100"/><circle r="{b.RING}"/><circle r="{b.HOLE}"/>'
        f'<line x1="-{b.BLUE}" y1="{b.GAP/2}" x2="{b.BLUE}" y2="{b.GAP/2}"/>'
        f'<line x1="0" y1="0" x2="{f(vx*b.RING*1.3)}" y2="{f(vy*b.RING*1.3)}" stroke-dasharray="none" stroke-width="0.3"/>'
        f'<line x1="0" y1="-{b.BLUE}" x2="0" y2="{b.BLUE}" stroke-dasharray="0.4 0.8"/></g>')
    wipe = (f'<clipPath id="{uid}-wipe" class="wipe"><rect x="-30" y="-30" width="60" height="60"/></clipPath>')
    s = f"#{uid}"
    w, l = T["bp_wipe"], T["bp_lines"]
    css = (css_common(uid) +
           f"{s} .bp{{opacity:0;animation:{uid}-bp {l[1]}s linear {l[0]}s both}}"
           f"@keyframes {uid}-bp{{0%{{opacity:0}}25%{{opacity:1}}60%{{opacity:1}}100%{{opacity:0}}}}"
           f"{s} .wipe rect{{transform-box:fill-box;transform-origin:0 50%;animation:{uid}-wipe {w[1]}s {EASE} {w[0]}s both}}"
           f"@keyframes {uid}-wipe{{from{{transform:scaleX(0)}}to{{transform:scaleX(1)}}}}"
           f"@media (prefers-reduced-motion:reduce){{{s} *{{animation:none!important}}{s} .bp{{opacity:0}}}}")
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-28 -28 56 56" width="512" height="512" id="{uid}">'
            f'<title>Dayside Station, construction</title><defs>{clips}{wipe}</defs><style>{css}</style>'
            f'<g clip-path="url(#{uid}-wipe)">{body}</g>{lines}</svg>\n')


def write(name, text):
    p = os.path.join(OUT, name)
    open(p, "w").write(text)
    return p



def write_demo():
    ids = {}
    html = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Dayside Station motion</title>
<style>
body{{font-family:Roboto,system-ui,sans-serif;margin:0;color:{INK};background:{PAPER}}}
main{{max-width:1300px;margin:0 auto;padding:28px}}
h1{{margin:0 0 4px}} h2{{margin:36px 0 6px;border-top:2px solid {INK};padding-top:12px}}
p{{max-width:75ch;line-height:1.5;margin:6px 0}}
.row{{display:flex;flex-wrap:wrap;gap:20px;align-items:center}}
.stage{{display:flex;align-items:center;justify-content:center;padding:28px;border:1px solid #d8d2c4;border-radius:6px}}
.stage.dark{{background:{INK}}} .stage.light{{background:{PAPER}}}
button{{font:inherit;padding:8px 14px;border:1px solid {INK};background:#fff;border-radius:4px;cursor:pointer}}
code{{background:#ece6d8;padding:1px 5px;border-radius:3px}}
.lk svg{{width:560px;height:auto;display:block}} .mk svg{{width:260px;height:260px;display:block}}
table{{border-collapse:collapse;background:#fff;font-size:14px}} td,th{{border:1px solid #ddd6c6;padding:6px 10px;text-align:left}}
</style></head><body><main>
<h1>Dayside Station motion</h1>
<p>Mark and lockup animations are plain CSS inside the SVG files in this folder. No scripts, and they stay sharp at any size. With <code>prefers-reduced-motion</code> on, they show the finished mark and do not move.</p>

<h2>1. Boot reveal (about 2.8 s, plays once)</h2>
<p>The horizon draws out from the center. The earth bands bloom in, 40 ms apart, blue first. The sun rises from behind the horizon while the rays spin like a gear, then slow to a stop in the 36.87° pose, where two tips land on the horizon. The wordmark slides in as the spin settles.</p>
<p><button onclick="replay('boot')">Replay</button></p>
<div id="boot" class="row">
<div class="stage light lk">{svg_lockup_hero("light", "lkl")}</div>
<div class="stage dark lk">{svg_lockup_hero("dark", "lkd")}</div>
<div class="stage light mk">{svg_mark_hero("light", "mkl")}</div>
<div class="stage dark mk">{svg_mark_hero("dark", "mkd")}</div>
</div>
<p style="margin-top:10px">As a file: <img src="lockup-hero-light.svg" id="asimg" style="height:60px;vertical-align:middle;border:1px solid #ddd6c6;background:#fff;padding:6px"> <button onclick="document.getElementById('asimg').src='lockup-hero-light.svg?'+Date.now()">Reload the image</button></p>

<h2>2. Working state (loop, with snap to rest)</h2>
<p>The earth and the horizon never move. Only the rays turn, at {T['idle_deg_per_s']}° per second, around the shared center. When the work is done, they ease forward to the next 45° step, so the mark comes to rest in its normal pose without ever turning backward.</p>
<p><button onclick="snap()">Finish loading</button> <button onclick="startIdle()">Start loading again</button></p>
<div class="row"><div class="stage light mk" id="idlewrap">{svg_idle("idl")}</div></div>

<h2>3. Blueprint reveal (about 1 s, for About screens)</h2>
<p>The fills wipe in from the left while thin dashed construction lines flash over the mark (the 25u circle, the 15u ring, the hole, the horizon and the 36.87° ray axis), then dissolve.</p>
<p><button onclick="replay('bp')">Replay</button></p>
<div id="bp" class="row"><div class="stage light mk">{svg_blueprint("bpl")}</div></div>

<h2>4. Timing</h2>
<table><tr><th>Beat</th><th>Start</th><th>Length</th></tr>
<tr><td>Horizon draws</td><td>{T['hz_draw'][0]} s</td><td>{T['hz_draw'][1]} s</td></tr>
<tr><td>Earth bands (blue, green, core)</td><td>{T['earth'][0][0]}, {T['earth'][1][0]}, {T['earth'][2][0]} s</td><td>{T['earth'][0][1]} s each</td></tr>
<tr><td>Sun rises</td><td>{T['sun_rise'][0]} s</td><td>{T['sun_rise'][1]} s</td></tr>
<tr><td>Rays spin down ({T['spin_deg']}°, peak {SPIN_PEAK_DPS:.0f}°/s)</td><td>{T['rays_turn'][0]} s</td><td>{T['rays_turn'][1]} s</td></tr>
<tr><td>Horizon line dissolves</td><td>{T['hz_fade'][0]} s</td><td>{T['hz_fade'][1]} s</td></tr>
<tr><td>Wordmark wipes in, fades in and tightens its spacing (lockup)</td><td>{T['wordmark'][0]} s</td><td>{T['wordmark'][1]} s</td></tr></table>
<p>Easing: <code>{EASE}</code> for the pop and the rise, <code>{SPIN_EASE}</code> for the spin-down. Source of truth for all timing: <code>construction/motion.py</code>.</p>

<script>
function replay(id){{
  const root=document.getElementById(id);
  root.getAnimations({{subtree:true}}).forEach(a=>{{a.cancel();a.play();}});
}}
const SPIN={360/T['idle_deg_per_s']:g}*1000;
function rays(){{return document.querySelector('#idl .rays');}}
function angleNow(){{
  const m=new DOMMatrix(getComputedStyle(rays()).transform);
  let a=Math.atan2(m.b,m.a)*180/Math.PI; if(a<0)a+=360; return a;
}}
function snap(){{
  const r=rays(), a=angleNow();
  const next=Math.ceil((a+8)/45)*45;               // at least a few degrees ahead, never backward
  r.getAnimations().forEach(x=>x.cancel());
  r.style.animation='none';
  r.animate([{{transform:`rotate(${{a}}deg)`}},{{transform:`rotate(${{next}}deg)`}}],
            {{duration:450+(next-a)*10,easing:'{EASE}',fill:'forwards'}});
}}
function startIdle(){{
  const r=rays(); r.getAnimations().forEach(x=>x.cancel());
  r.style.animation='none'; void r.getBoundingClientRect(); r.style.animation='';
}}
</script></main></body></html>"""
    return html


if __name__ == "__main__":
    write("mark-hero-light.svg", svg_mark_hero("light"))
    write("mark-hero-dark.svg", svg_mark_hero("dark"))
    write("lockup-hero-light.svg", svg_lockup_hero("light"))
    write("lockup-hero-dark.svg", svg_lockup_hero("dark"))
    write("mark-idle.svg", svg_idle())
    write("mark-blueprint.svg", svg_blueprint())
    open(os.path.join(OUT, "motion-demo.html"), "w").write(write_demo())
    print("wrote motion svgs and demo")
