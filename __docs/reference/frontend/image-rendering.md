# Sharp images on every screen

How to keep posters, covers and avatars free of jagged edges and blur on the household's displays. For paint speed (shadows, gradients, scroll jank) see [WebView paint performance](../core/webview-paint-performance.md).

## The rule

Ask the server for the image at the size it is drawn, in device pixels. Do not hand the browser a large original and let it shrink the picture.

A browser shrinks an image with a fast filter that looks at only a few source pixels for each screen pixel. Past about 2x reduction it skips detail, and thin strokes such as poster lettering come out stair-stepped. How bad it looks depends on the GPU and driver: the same page that is jagged on the garage box is smooth in Chrome on a Mac. A resize done once on the server uses a proper resampler and gives the same result everywhere.

## Sizes to know

Device pixels = CSS pixels x the screen's scale. The image has to cover device pixels.

| Screen | Scale | Notes |
| --- | --- | --- |
| Garage gym box (Dayside Terminal, Electron) | 1.4 | `KIOSK_SCALE` in `/etc/dayside/kiosk.env`, passed as `force-device-scale-factor`. Panel is 1920x1080 |
| Sway terminal with a 1280x720 page | 1.5 | The output's `scale` in Sway's settings, not `KIOSK_SCALE`. Output is 1920x1080 |
| Living-room Shield (Android app WebView) | 2 | Page is 960x539 CSS pixels |
| Phones and tablets | 2 to 3 | Treat anything above 2 as 2 |
| Desktop browsers | 1 or 2 | |

A scale between whole numbers is normal. Never round it: rounding 1.4 down to 1 asks for a 240 px image to fill 286 device pixels, which is then stretched and soft.

## Plex artwork

Use `sizedPlexImage(src, boxWidth, boxHeight)` from `frontend/src/lib/plexImage.js`. Pass the CSS size of the box the image fills.

```jsx
const POSTER_BOX = [210, 315];
<img src={sizedPlexImage(show.image, ...POSTER_BOX)} />
```

- It rewrites a proxied Plex path to Plex's own resize endpoint (`/photo/:/transcode`), which resamples once and caches the result.
- The width is the box width times the screen scale (capped at 2), rounded up to the next step of 160, 240, 320, 480, 640 or 960. The steps keep a fluid grid from asking for a new size at every column width.
- A source that is not a proxied Plex image, or is already sized, is returned unchanged.
- Give it the largest box the image can reach in that layout. A box that is too small produces a soft image; one that is too large costs only bytes.

Any new grid or list of Plex artwork should use it. An `<img>` whose `src` is the bare `thumb` or `image` field from the API is loading the original.

## Other images

- **Icons and glyphs:** keep them as SVG. Do not convert an SVG to a PNG or draw it to a canvas.
- **Avatars:** they are drawn small. Serve a file close to the drawn size times 2.
- **Pixel art:** the one place for `image-rendering: pixelated`, and only at whole-number enlargement.
- **Canvas:** set the backing size to CSS size x `devicePixelRatio` and scale the context, or everything on it is drawn at scale 1 and stretched.
- **Enlarging with `transform: scale()`:** the image is stretched from the pixels it already has. Load it at the enlarged size if it stays enlarged.

## What was ruled out on an X11 terminal (2026-12-25)

The fitness program grid showed stair-stepped poster lettering. The terminal's GPU settings were not the cause: its control socket (`GET /status` on `/run/dayside-kiosk/control.sock`) reported GPU rasterization and compositing both enabled. The posters were originals from 225 to 1125 px wide, drawn 286 device pixels wide. Asking Plex for 320x480 fixed the source of the problem; no Electron switch was changed.

## How to check a screen

1. Take a lossless capture of the real screen. On a Linux device, as the desktop user: `scrot` to a `.png` on X11, or `grim -o OUTPUT` to a `.png` on Sway. The kiosk's own screenshots are JPEG and add their own artifacts, so do not judge edges from them.
2. Zoom into lettering or a diagonal edge. Stair steps of more than one pixel mean the image was shrunk on the device.
3. In the page, compare the image's `naturalWidth` with its drawn width times `devicePixelRatio`. Between 1x and 2x is good. Above 2x, ask for a smaller file. Below 1x, ask for a larger one.
4. If the ratio is right and edges are still rough, then look at the display: output resolution matching the panel (`KIOSK_MODE`), and the GPU status above.
