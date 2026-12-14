#!/usr/bin/env python3
"""Build logo-construction.html: system D and all its variants in one self-contained file.

Run build.py D and android.py first. Images are embedded as data URIs, so the
HTML file can be moved or shared on its own.
"""
import base64, math, os, sys

sys.argv = ["build.py", "D"]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build as b  # noqa: E402

ROOT = b.OUT


def uri(rel):
    path = os.path.join(ROOT, rel)
    mime = "image/svg+xml" if rel.endswith(".svg") else "image/png"
    return f"data:{mime};base64," + base64.b64encode(open(path, "rb").read()).decode()


MARK = uri("logo-sun-earth-constructed-D.svg")
SHEET = uri("logo-construction-sheet-D.svg")
MASK = uri("android/ic_stat_daylight.svg")
DENS = [(n, px, uri(f"android/res/drawable-{n}/ic_stat_daylight.png"))
        for n, px in (("mdpi", 24), ("hdpi", 36), ("xhdpi", 48), ("xxhdpi", 72), ("xxxhdpi", 96))]


def tile(src, size, bg, label=None, cls=""):
    cap = f"<figcaption>{label}</figcaption>" if label else ""
    return (f'<figure class="{cls}"><div class="bgbox" style="background:{bg}">'
            f'<img src="{src}" width="{size}" height="{size}" alt=""></div>{cap}</figure>')


def tint_tile(src, size, fg, bg, label):
    """Simulate Android tinting: use the alpha channel only, fill with one colour."""
    return (f'<figure><div class="bgbox" style="background:{bg}">'
            f'<div class="tint" style="width:{size}px;height:{size}px;background:{fg};'
            f'-webkit-mask:url({src}) center/contain no-repeat;mask:url({src}) center/contain no-repeat"></div>'
            f'</div><figcaption>{label}</figcaption></figure>')


bands = [("Sun hole", "0 to 5", b.HOLE), ("Sun ring (yellow)", "5 to 15", b.RING - b.HOLE),
         ("Earth core (dark green)", "0 to 10", b.CORE),
         ("Earth light green", "10 to 20", b.GREEN - b.CORE), ("Earth blue", "20 to 25", b.BLUE - b.GREEN)]
band_rows = "".join(f"<tr><td>{n}</td><td>{r}u</td><td>{w}u</td><td>{100*w/b.BLUE:.0f}%</td><td>{w/b.HOLE:g} × hole</td></tr>"
                    for n, r, w in bands)

sizes = [256, 128, 64, 48, 32, 24, 16]
size_row = lambda src, bg: "".join(tile(src, s, bg, f"{s}px") for s in sizes)

html = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Dayside Station mark: construction, system D</title>
<style>
body{{font-family:system-ui,-apple-system,sans-serif;margin:0;color:#1f2933;background:#f4f1ea}}
main{{max-width:1500px;margin:0 auto;padding:24px}}
h1{{margin:0 0 4px}} h2{{margin:40px 0 8px;border-top:2px solid #1f2933;padding-top:12px}}
p.lead{{margin:0 0 8px;max-width:70ch}}
.row{{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-end}}
figure{{margin:0;text-align:center;font-size:12px}}
figcaption{{margin-top:4px}}
.bgbox{{display:inline-flex;align-items:center;justify-content:center;padding:12px;border:1px solid #d8d2c4}}
.sheet{{width:100%;border:1px solid #1f2933;background:#f4f1ea}}
table{{border-collapse:collapse;background:#fbfaf6;font-size:14px}}
td,th{{border:1px solid #d8d2c4;padding:6px 12px;text-align:left}}
code{{background:#e9e4d8;padding:1px 5px;border-radius:3px}}
.two{{display:grid;grid-template-columns:1fr 1fr;gap:24px}}
@media(max-width:900px){{.two{{grid-template-columns:1fr}}}}
.ok{{color:#0a6b2d;font-weight:600}}
</style></head><body><main>
<h1>Dayside Station mark</h1>
<p class="lead">System D. Radii from one shared center: 5, 10, 15, 20, 25 (1:2:3:4:5). Everything below is generated from <code>construction/build.py</code> and <code>construction/android.py</code>.</p>

<h2>1. Construction sheet</h2>
<img class="sheet" src="{SHEET}" alt="Construction sheet, system D">

<h2>2. Specification</h2>
<div class="two"><div>
<table><tr><th>Band</th><th>Radius</th><th>Width</th><th>% of R</th><th>vs hole</th></tr>{band_rows}</table>
</div><div>
<table>
<tr><th colspan="2">Rules</th></tr>
<tr><td>Unit</td><td>1u = hole radius / 5. Canvas 512 px: 1u = {b.PXU:.1f} px</td></tr>
<tr><td>Centers</td><td>Sun and earth share one center O</td></tr>
<tr><td>Ray width</td><td>{b.WIDTH}u, equal to ring thickness</td></tr>
<tr><td>Ray length</td><td>√({b.BLUE}² − {b.RING}²) = {b.LEN:.0f}u, so every vertex is on r = {b.BLUE}u</td></tr>
<tr><td>Tilt</td><td>atan({b.RING}/{b.LEN:.0f}) = {b.TILT:.2f}° (3-4-5 triangle). Vertices at 0, 45, 90, 135, 180°</td></tr>
<tr><td>Corner radius</td><td>{b.CORNER}u, half the ray width</td></tr>
<tr><td>Horizon gap</td><td>{b.GAP}u (hole radius / 4). Earth is cut off below the sun's center line</td></tr>
<tr><td>Size</td><td>{int(b.D)} × {int(b.D)}u, square</td></tr>
<tr><td>Midpoint rule 1</td><td>Core r {b.CORE}u = midpoint of yellow ring (5 to 15) <span class="ok">OK</span></td></tr>
<tr><td>Midpoint rule 2</td><td>Ring outer {b.RING}u = midpoint of light green (10 to 20) <span class="ok">OK</span></td></tr>
</table></div></div>

<h2>3. Full colour</h2>
<p class="lead">Red <code>{b.C_RAY}</code>, yellow <code>{b.C_RING}</code>, light blue <code>{b.C_BLUE}</code>, light green <code>{b.C_GREEN}</code>, dark green <code>{b.C_CORE}</code>.</p>
<div class="row">{tile(MARK,300,"#ffffff","on white")}{tile(MARK,300,"#111111","on dark")}{tile(MARK,300,"#e8f1f8","on tint")}</div>
<h3>Sizes</h3>
<div class="row">{size_row(MARK,"#ffffff")}</div>
<div class="row" style="margin-top:8px">{size_row(MARK,"#111111")}</div>

<h2>4. Android notification and Android Auto (alpha only)</h2>
<p class="lead">Android keeps only the alpha channel of small icons and tints them. The icon is strictly two-tone: solid shape on transparent, with no grey fills, because many devices do not render partial opacity as a tone. The sun and the earth band are told apart by shape. The horizon gap is widened to 2.5u so it stays a clean pixel at 24 px. Previews are tinted the way the system would: pure white on black, pure black on white.</p>
<div class="row">
{tint_tile(MASK,192,"#ffffff","#000000","white on black")}
{tint_tile(MASK,192,"#000000","#ffffff","black on white")}
</div>
<h3>Status bar sizes (24 dp)</h3>
<div class="row">
{"".join(tint_tile(src, px, "#ffffff", "#000000", f"{n} {px}px") for n, px, src in DENS)}
</div>
<div class="row" style="margin-top:8px">
{"".join(tint_tile(src, px, "#000000", "#ffffff", f"{n} {px}px") for n, px, src in DENS)}
</div>
<p class="lead" style="margin-top:12px">Files: <code>android/ic_stat_daylight.svg</code> and <code>android/res/drawable-*/ic_stat_daylight.png</code>.</p>
</main></body></html>"""

open(os.path.join(ROOT, "logo-construction.html"), "w").write(html)
print("wrote logo-construction.html", len(html) // 1024, "KB")
