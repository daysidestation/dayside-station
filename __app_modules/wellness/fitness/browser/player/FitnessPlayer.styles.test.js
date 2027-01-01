import { describe, it, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import * as sass from 'sass';

// An unclosed brace once put the last 110 lines of this sheet inside the footer's stacked layout.
// The chart lost its box, spread over the whole video area behind the picture, and showed
// whenever the video stalled. Nesting mistakes compile without an error, so check the result.
const { css } = sass.compile(fileURLToPath(new URL('./FitnessPlayer.scss', import.meta.url)));
const selectors = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/^\s*([^{}@/][^{}]*)\{/gm)].flatMap((m) => m[1].split(',').map((s) => s.trim()));

describe('FitnessPlayer.scss nesting', () => {
  it.each(['.fitness-chart-overlay', '.fitness-player.cycle-dim video'])('%s applies on its own', (selector) => {
    expect(selectors).toContain(selector);
  });

  it('keeps only footer parts inside the stacked footer', () => {
    const inside = selectors.filter((s) => s.startsWith('.fitness-player-footer.stack-mode '));
    expect(inside.length).toBeGreaterThan(0);
    expect(inside.filter((s) => !s.startsWith('.fitness-player-footer.stack-mode .footer-'))).toEqual([]);
  });
});
