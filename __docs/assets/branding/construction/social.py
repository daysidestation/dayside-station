#!/usr/bin/env python3
"""Square profile images for social platforms, system D mark.

The mark is inscribed in a circle of radius 25u about its centre O, so a circular
crop never cuts it. Canvas side = 60u (mark = 83.3% of the side, 5u clear
ring to the crop circle = one hole radius). Output goes to ../social/.
"""
import os, subprocess, sys
sys.argv = ["build.py", "D"]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build as b

OUT = os.path.join(b.OUT, "social")
os.makedirs(OUT, exist_ok=True)
PAPER, INK = "#FAF8F3", "#1D1F1C"


def svg(canvas_u, bg, px=1024):
    k = px / canvas_u
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {px} {px}" width="{px}" height="{px}">'
            f'{b.DEFS}<rect width="{px}" height="{px}" fill="{bg}"/>'
            f'<g transform="translate({px/2},{px/2}) scale({b.f(k)})">{b.mark_body()}</g></svg>\n')


def png(svg_text, name, px):
    s = os.path.join(OUT, name + ".svg")
    open(s, "w").write(svg_text)
    subprocess.run(["rsvg-convert", "-w", str(px), "-h", str(px), s, "-o", os.path.join(OUT, name + f"-{px}.png")], check=True)
    return s


if __name__ == "__main__":
    for tone, bg in (("light", PAPER), ("dark", INK)):
        s = svg(60, bg)
        png(s, f"profile-{tone}", 1024)
        # also 400 px for platforms that ask for it
        subprocess.run(["rsvg-convert", "-w", "400", "-h", "400", os.path.join(OUT, f"profile-{tone}.svg"),
                        "-o", os.path.join(OUT, f"profile-{tone}-400.png")], check=True)
        os.remove(os.path.join(OUT, f"profile-{tone}.svg")) if False else None
    # margin study, not shipped
    study = os.path.join("/tmp/sun", "study"); os.makedirs(study, exist_ok=True)
    for cu in (56, 60, 70, 80):
        open(f"{study}/m{cu}.svg", "w").write(svg(cu, PAPER, 400))
    print("ok")
