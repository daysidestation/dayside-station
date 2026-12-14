#!/usr/bin/env python3
"""Render the Dayside Station video bumper (1280x720, 30 fps) from the CSS animation.

Open motion/bumper.html in a browser to watch it loop. Each video frame loads motion/bumper.html#<seconds> in headless Chrome. The page pauses every
animation at that time, so the video is exactly the CSS timeline and nothing else.
Needs Google Chrome and ffmpeg. Output: ../motion/dayside-bumper.mp4
"""
import concurrent.futures as cf
import os, shutil, subprocess, sys, tempfile

sys.argv = ["motion.py"]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import motion as m  # noqa: E402

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
FPS, SECONDS = 30, 3.8
W, H = 1280, 720
OUT = m.OUT
PAGE = os.path.join(OUT, "bumper.html")

html = f"""<!doctype html><html><head><meta charset="utf-8"><style>
html,body{{margin:0;width:{W}px;height:{H}px;background:{m.INK};overflow:hidden}}
body{{display:flex;align-items:center;justify-content:center}}
svg{{width:1040px;height:auto;display:block}}
</style></head><body>{m.svg_lockup_hero("dark", "bm")}
<script>
// With a time in the URL hash (#1.2, in seconds) the page freezes there. This is how
// bumper.py renders each video frame. With no hash it just plays, and loops.
const h=location.hash.slice(1);
if(h!==""){{
  const t=parseFloat(h);
  document.getAnimations().forEach(a=>{{a.pause();a.currentTime=t*1000}});
}}else{{
  setInterval(()=>document.getAnimations().forEach(a=>{{a.cancel();a.play()}}),4500);
}}
</script></body></html>"""
open(PAGE, "w").write(html)


def frame(i, folder):
    t = i / FPS
    png = os.path.join(folder, f"f{i:04d}.png")
    prof = tempfile.mkdtemp(prefix="bump-")
    try:
        subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", f"--user-data-dir={prof}",
                        f"--window-size={W},{H}", f"--screenshot={png}", f"file://{PAGE}#{t:.4f}"],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60)
    finally:
        shutil.rmtree(prof, ignore_errors=True)
    return png if os.path.exists(png) else None


def frame_retry(i, folder, tries=4):
    for _ in range(tries):
        r = frame(i, folder)
        if r:
            return r
    return None


if __name__ == "__main__":
    n = int(FPS * SECONDS)
    folder = tempfile.mkdtemp(prefix="bumper-frames-")
    with cf.ThreadPoolExecutor(max_workers=4) as ex:
        res = list(ex.map(lambda i: frame_retry(i, folder), range(n)))
    missing = [i for i, r in enumerate(res) if not r]
    if missing:
        sys.exit(f"missing frames: {missing[:10]}")
    mp4 = os.path.join(OUT, "dayside-bumper.mp4")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(FPS), "-i", os.path.join(folder, "f%04d.png"),
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", "-movflags", "+faststart", mp4], check=True)
    shutil.rmtree(folder, ignore_errors=True)
    print("wrote", mp4)
