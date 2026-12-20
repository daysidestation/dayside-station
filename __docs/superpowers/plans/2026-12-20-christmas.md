# Christmas surround implementation plan

Implement [the approved design](../specs/2026-12-20-christmas-design.md) in the media module with Sass and static JPEG and WebP assets. Keep player geometry measurement, curtain timing and the snow option intact.

## Checks and implementation

- [ ] In __app_modules/media/media/browser/surround/themes/christmas.test.mjs check the three assets, mirrored fabric, left poster spacing and absence of SVG or animated decoration on the picture. Run the theme test and confirm failure.
- [ ] In christmas.scss reserve the outside gap from the left rail, keep the video column width and anchor small corner backgrounds to the poster and title. Preserve collapsed and non-poster layouts. Flip only the right curtain artwork.
- [ ] Run Vitest for christmas.test.mjs, SurroundFrame.videoPath, curtain.test and PosterCard.test. Verify other themes, reduced motion, clear video and existing snow behavior.
- [ ] Commit to main, build and check the Shield for long titles, poster legibility, spacing at 960 CSS pixels, transition visibility and steady render rate.
