#!/usr/bin/env python3
"""Roll the Dayside Station mark (system D) out to the places that use a logo.

Run build.py D, wordmark.py, social.py and android.py first. This script then writes:

DaysideStation (this repo)
  frontend/public/icon.svg, icon-192.png, icon-512.png, apple-touch-icon.png, favicon.ico
  frontend/src/assets/brand/lockup-on-dark.svg, lockup-on-light.svg   (the Admin sidebar)
  __platforms/android/shell/.../drawable/ic_dayside_mark.xml, ic_dayside_mark_monochrome.xml
  __platforms/android/shell-kit/.../drawable/ic_dayside_small.xml
  __platforms/chromium/shell/icon-16.png, icon-32.png, icon-48.png, icon-128.png   (the browser extension)
  __docs/assets/household-floorplan.svg   (the small embedded Dayside mark)

dayside-site (sibling repo, the marketing site)
  assets/logo.svg, logo-lockup.svg, logo-lockup-light.svg
  assets/email/logo-128.png, logo-192.png, lockup-600.png, wordmark-560.png
  assets/household-floorplan.svg, assets/social/og.png (through the site's own tools/build-og.py)

It never commits. Needs rsvg-convert and ImageMagick (magick).
"""
import base64, math, os, re, shutil, subprocess, sys, tempfile

sys.argv = ["build.py", "D"]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build as b  # noqa: E402

BRAND = b.OUT
REPO = os.path.abspath(os.path.join(BRAND, "..", "..", ".."))
SITE = os.path.abspath(os.path.join(REPO, "..", "dayside-site"))
PUBLIC = os.path.join(REPO, "frontend", "public")
ANDROID = os.path.join(REPO, "__platforms", "android")
CHROMIUM = os.path.join(REPO, "__platforms", "chromium", "shell")
FAVICON_GAP = 2.5          # u. The master gap (1.25u) is under a pixel at 16 px.


def read(p):
    with open(p) as fh:
        return fh.read()


def write(p, text):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w") as fh:
        fh.write(text)


def svg_to_png(svg_path, out, w, h=None, bg=None):
    cmd = ["rsvg-convert", "-w", str(w), "-h", str(h or w)]
    if bg:
        cmd += ["-b", bg]
    subprocess.run(cmd + [svg_path, "-o", out], check=True)


# ---- a mark with a custom gap and tight crop (favicons) ---------------------------------------
def tight_mark_svg(gap, pad=0.6):
    rays = "".join(f'<path d="{b.ray_path()}" fill="{b.C_RAY}" transform="rotate({b.f(a)})"/>' for a in b.ray_angles)
    ring = (f'<path fill-rule="evenodd" fill="{b.C_RING}" d="M{-b.RING},0 a{b.RING},{b.RING} 0 1 0 {2*b.RING},0 '
            f'a{b.RING},{b.RING} 0 1 0 {-2*b.RING},0 Z M{-b.HOLE},0 a{b.HOLE},{b.HOLE} 0 1 0 {2*b.HOLE},0 '
            f'a{b.HOLE},{b.HOLE} 0 1 0 {-2*b.HOLE},0 Z"/>')
    layers = b.disc(b.BLUE, b.C_BLUE) + b.disc(b.GREEN, b.C_GREEN) + b.disc(b.CORE, b.C_CORE)
    defs = (f'<defs><clipPath id="s"><rect x="-60" y="-60" width="120" height="60"/></clipPath>'
            f'<clipPath id="e"><rect x="-60" y="{gap}" width="120" height="60"/></clipPath></defs>')
    v = b.BLUE + pad
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{-v} {-v} {2*v} {2*v}">{defs}'
            f'<g clip-path="url(#e)">{layers}</g><g clip-path="url(#s)">{rays}{ring}</g></svg>')


# ---- Android vector drawables ------------------------------------------------------------------
def fmt(x):
    return ("%.3f" % x).rstrip("0").rstrip(".")


def half_disc(r, gap, color):
    x0 = math.sqrt(r * r - gap * gap)
    return (f'<path android:pathData="M{fmt(-x0)},{fmt(gap)} A{r},{r} 0 0 0 {fmt(x0)},{fmt(gap)} Z" '
            f'android:fillColor="{color}" />')


def band(r_out, r_in, gap, color):
    xo, xi = math.sqrt(r_out ** 2 - gap ** 2), math.sqrt(r_in ** 2 - gap ** 2)
    return (f'<path android:pathData="M{fmt(-xo)},{fmt(gap)} A{r_out},{r_out} 0 0 0 {fmt(xo)},{fmt(gap)} '
            f'L{fmt(xi)},{fmt(gap)} A{r_in},{r_in} 0 0 1 {fmt(-xi)},{fmt(gap)} Z" android:fillColor="{color}" />')


def ring_xml(color):
    return (f'<path android:fillType="evenOdd" android:pathData="M{-b.RING},0 a{b.RING},{b.RING} 0 1 0 {2*b.RING},0 '
            f'a{b.RING},{b.RING} 0 1 0 {-2*b.RING},0 Z M{-b.HOLE},0 a{b.HOLE},{b.HOLE} 0 1 0 {2*b.HOLE},0 '
            f'a{b.HOLE},{b.HOLE} 0 1 0 {-2*b.HOLE},0 Z" android:fillColor="{color}" />')


def sun_xml(ray_color, ring_color, indent):
    pad = " " * indent
    out = [f'{pad}<group>', f'{pad}    <clip-path android:pathData="M-30,-30 H30 V0 H-30 Z" />']
    for a in b.ray_angles:
        out.append(f'{pad}    <group android:rotation="{fmt(a)}">')
        out.append(f'{pad}        <path android:pathData="{b.ray_path()}" android:fillColor="{ray_color}" />')
        out.append(f'{pad}    </group>')
    out.append(f'{pad}    {ring_xml(ring_color)}')
    out.append(f'{pad}</group>')
    return "\n".join(out)


def vector(width_dp, viewport, group_attrs, comment, body):
    return (f'<?xml version="1.0" encoding="utf-8"?>\n<!-- {comment} -->\n'
            f'<vector xmlns:android="http://schemas.android.com/apk/res/android"\n'
            f'    android:width="{width_dp}dp" android:height="{width_dp}dp" android:viewportWidth="{viewport}" android:viewportHeight="{viewport}">\n'
            f'    <group {group_attrs}>\n{body}\n    </group>\n</vector>\n')


def android_files():
    safe = 33 / b.BLUE                 # dp per u: the mark fills the 33 dp radius circle every launcher mask keeps
    attrs = f'android:translateX="54" android:translateY="54" android:scaleX="{fmt(safe)}" android:scaleY="{fmt(safe)}"'
    earth = "\n".join("        " + half_disc(r, b.GAP, c) for r, c in
                      ((b.BLUE, "#FF8FCDF4"), (b.GREEN, "#FF2F8A4E"), (b.CORE, "#FF1E6B3A")))
    sun = sun_xml("#FFE4481C", "#FFFFAE1A", 8)
    full = vector(108, 108, attrs,
                  "The Dayside Station mark (sun over a section of earth), flat, from\n"
                  "     __docs/assets/branding/logo-sun-earth-constructed-D.svg, redrawn here as a vector with the same\n"
                  "     geometry. 1 unit of the mark is 1.32 dp around the centre of the 108 dp adaptive layer: the mark's\n"
                  "     radius (25 units, 33 dp) fills the 33 dp circle every launcher mask keeps, and the ground\n"
                  "     behind it is transparent. Regenerate with __docs/assets/branding/construction/export_icons.py.",
                  f"        <!-- The earth below the horizon: blue, light green, deep green. -->\n{earth}\n"
                  f"        <!-- The sun above the horizon: rays, then the ring with its hole. -->\n{sun}")
    # themed icon: pure white, two tones by shape, the wider icon gap (see android.py)
    icon_gap = 2.5
    mono_body = (f"        <!-- The earth band below the horizon. -->\n        {band(b.GREEN, b.CORE, icon_gap, '#FFFFFFFF')}\n"
                 f"        <!-- The sun above the horizon. -->\n{sun_xml('#FFFFFFFF', '#FFFFFFFF', 8)}")
    mono = vector(108, 108, attrs,
                  "The monochrome layer of the launcher icon: the mark in one colour, which a themed-icon launcher\n"
                  "     tints. Same placement as ic_dayside_mark.xml. The earth is the band only, with a wider horizon gap,\n"
                  "     so the shape holds up in a single tone. Regenerate with construction/export_icons.py.",
                  mono_body)
    s = 0.44                           # 50 units across 22 dp
    small_attrs = f'android:translateX="12" android:translateY="{fmt(12 + 2.5 * s)}" android:scaleX="{s}" android:scaleY="{s}"'
    small = vector(24, 24, small_attrs,
                   "The mark as a status-bar and notification icon: one colour, which the system tints. The same shape\n"
                   "     as ic_dayside_mark_monochrome.xml, scaled to 22 dp. Keep the two in step.",
                   mono_body)
    return full, mono, small


# ---- floorplan: swap the small embedded Dayside PNG -------------------------------------------
def embedded_dayside_png(path):
    """Base64 of the small Dayside mark that follows the attribution comment in the floorplan."""
    s = read(path)
    i = s.index("Dayside Station mark from") if "Dayside Station mark from" in s else s.index("Dayside Station mark from")
    return re.search(r'<image x="\d+" y="\d+" width="\d+" height="\d+" xlink:href="data:image/png;base64,([^"]+)"', s[i:]).group(1)


def swap_floorplan(path, old_b64, new_b64):
    s = read(path)
    s = s.replace(old_b64, new_b64)
    s = s.replace("Dayside Station mark from __docs/assets/branding/logo.svg",
                  "Dayside Station mark from __docs/assets/branding/logo-sun-earth-constructed-D.svg")
    write(path, s)


def chromium_icons():
    """Toolbar sizes use the favicon mark. 128 is for the extensions page, where the master gap shows."""
    with tempfile.TemporaryDirectory() as tmp:
        for n in (16, 32, 48, 128):
            src = os.path.join(tmp, f"{n}.svg")
            write(src, tight_mark_svg(b.GAP if n == 128 else FAVICON_GAP))
            svg_to_png(src, os.path.join(CHROMIUM, f"icon-{n}.png"), n)


def main():
    mark = os.path.join(BRAND, "logo-sun-earth-constructed-D.svg")
    lock = os.path.join(BRAND, "logo-lockup-dayside.svg")
    lock_l = os.path.join(BRAND, "logo-lockup-dayside-light.svg")
    word = os.path.join(BRAND, "logo-wordmark-dayside.svg")
    prof = os.path.join(BRAND, "social", "profile-light.svg")
    for f_ in (mark, lock, lock_l, word, prof):
        if not os.path.exists(f_):
            sys.exit(f"missing {f_}. Build the branding assets first.")

    # --- frontend
    brand = os.path.join(REPO, "frontend", "src", "assets", "brand")           # the Admin sidebar
    os.makedirs(brand, exist_ok=True)
    shutil.copyfile(lock_l, os.path.join(brand, "lockup-on-dark.svg"))
    shutil.copyfile(lock, os.path.join(brand, "lockup-on-light.svg"))
    shutil.copyfile(mark, os.path.join(PUBLIC, "icon.svg"))
    svg_to_png(mark, os.path.join(PUBLIC, "icon-512.png"), 512)
    svg_to_png(mark, os.path.join(PUBLIC, "icon-192.png"), 192)
    svg_to_png(prof, os.path.join(PUBLIC, "apple-touch-icon.png"), 180)       # Paper background, 83% fill
    tmp = tempfile.mkdtemp()
    fav = tight_mark_svg(FAVICON_GAP)
    write(os.path.join(tmp, "fav.svg"), fav)
    pngs = []
    for n in (16, 32, 48):
        p = os.path.join(tmp, f"f{n}.png")
        svg_to_png(os.path.join(tmp, "fav.svg"), p, n)
        pngs.append(p)
    subprocess.run(["magick"] + pngs + [os.path.join(PUBLIC, "favicon.ico")], check=True)

    # --- android
    full, mono, small = android_files()
    write(os.path.join(ANDROID, "shell", "src", "main", "res", "drawable", "ic_dayside_mark.xml"), full)
    write(os.path.join(ANDROID, "shell", "src", "main", "res", "drawable", "ic_dayside_mark_monochrome.xml"), mono)
    write(os.path.join(ANDROID, "shell-kit", "src", "main", "res", "drawable", "ic_dayside_small.xml"), small)

    # --- browser extension
    chromium_icons()

    # --- floorplan (both repos)
    p64 = os.path.join(tmp, "m64.png")
    svg_to_png(mark, p64, 64)
    b64 = base64.b64encode(open(p64, "rb").read()).decode()
    plan = os.path.join(REPO, "__docs", "assets", "household-floorplan.svg")
    old_b64 = embedded_dayside_png(plan)
    swap_floorplan(plan, old_b64, b64)

    # --- marketing site
    if os.path.isdir(SITE):
        A = os.path.join(SITE, "assets")
        shutil.copyfile(mark, os.path.join(A, "logo.svg"))
        shutil.copyfile(lock, os.path.join(A, "logo-lockup.svg"))
        shutil.copyfile(lock_l, os.path.join(A, "logo-lockup-light.svg"))
        svg_to_png(mark, os.path.join(A, "email", "logo-128.png"), 128)
        svg_to_png(mark, os.path.join(A, "email", "logo-192.png"), 192)
        # width only, keep the aspect ratio
        subprocess.run(["rsvg-convert", "-w", "600", lock, "-o", os.path.join(A, "email", "lockup-600.png")], check=True)
        subprocess.run(["rsvg-convert", "-w", "560", word, "-o", os.path.join(A, "email", "wordmark-560.png")], check=True)
        swap_floorplan(os.path.join(A, "household-floorplan.svg"), old_b64, b64)
        subprocess.run([sys.executable, os.path.join("tools", "build-og.py")], cwd=SITE, check=True)
    else:
        print("dayside-site not found next to this repo, skipped")
    shutil.rmtree(tmp, ignore_errors=True)
    print("done")


if __name__ == "__main__":
    main()
