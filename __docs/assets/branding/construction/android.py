#!/usr/bin/env python3
"""Android notification icon for system D.

Android discards colour on status bar and Android Auto small icons and keeps only
alpha. Many devices and launchers do not render partial opacity as a tone, so the
icon is strictly two-tone: solid white shape on transparent, no grey fills. The sun
and the earth band are told apart by shape (the horizon gap and the open centers),
not by opacity.

Outputs go in ../android/:
  ic_stat_daylight.svg           the icon, white on transparent
  res/drawable-*/ic_stat_daylight.png   24 dp at mdpi to xxxhdpi
"""
import os, subprocess, sys

sys.argv = ["build.py", "D"]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build as b  # noqa: E402

OUT = os.path.join(b.OUT, "android")
os.makedirs(OUT, exist_ok=True)

FILL_PX = 448            # mark width on the 512 canvas (32 px margin each side)
PXU = FILL_PX / b.D
# Horizon gap for the icon: 2.5u. At 24 px the master gap (1.25u) is half a pixel and shows as grey.
ICON_GAP = float(os.environ.get("ICON_GAP", 2.5))   # 2.5u = 1 px at 24 px, a clean whole-pixel gap

DEFS = (f'<defs><clipPath id="sun"><rect x="-60" y="-60" width="120" height="60"/></clipPath>'
        f'<clipPath id="earth"><rect x="-60" y="{ICON_GAP}" width="120" height="60"/></clipPath></defs>')


def annulus(r_out, r_in):
    return (f'<path fill-rule="evenodd" fill="#FFFFFF" d="'
            f'M{-r_out},0 a{r_out},{r_out} 0 1 0 {2*r_out},0 a{r_out},{r_out} 0 1 0 {-2*r_out},0 Z '
            f'M{-r_in},0 a{r_in},{r_in} 0 1 0 {2*r_in},0 a{r_in},{r_in} 0 1 0 {-2*r_in},0 Z"/>')


def icon_svg():
    rays = "".join(
        f'<path d="{b.ray_path()}" fill="#FFFFFF" transform="rotate({b.f(a)})"/>'
        for a in b.ray_angles)
    sun = f'<g clip-path="url(#sun)">{rays}{annulus(b.RING, b.HOLE)}</g>'
    band = f'<g clip-path="url(#earth)">{annulus(b.GREEN, b.CORE)}</g>'
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">'
            f'{DEFS}<g transform="translate(256,256) scale({b.f(PXU)})">{sun}{band}</g></svg>\n')


path = os.path.join(OUT, "ic_stat_daylight.svg")
open(path, "w").write(icon_svg())

for bucket, px in (("mdpi", 24), ("hdpi", 36), ("xhdpi", 48), ("xxhdpi", 72), ("xxxhdpi", 96)):
    d = os.path.join(OUT, "res", f"drawable-{bucket}")
    os.makedirs(d, exist_ok=True)
    subprocess.run(["rsvg-convert", "-w", str(px), "-h", str(px), path, "-o",
                    os.path.join(d, "ic_stat_daylight.png")], check=True)
print("ok", path, "gap", ICON_GAP)
