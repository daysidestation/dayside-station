import { describe, it, expect } from 'vitest';
import { PACKS } from "../../../../frontend/src/lib/theme/packs.mjs";
import { createAppTheme } from "../../../../frontend/src/lib/theme/createAppTheme.js";
import { DAYSIDE, DS_TOKENS, dsCssVars } from "../../../../frontend/src/lib/theme/tokens.mjs";

describe('life theme pack', () => {
  it('uses Dayside Sky for chrome, primary actions and focus indicators', () => {
    expect(dsCssVars(PACKS.life)['--ds-accent']).toBe(DAYSIDE.sky);
  });

  it('uses the shared blue ramp for Mantine controls', () => {
    const theme = createAppTheme(PACKS.life);
    expect(theme.primaryColor).toBe('blue');
    expect(theme.colors[theme.primaryColor]).toEqual(DS_TOKENS.blue);
    expect(theme.colors.surface).toHaveLength(10);
    expect(theme.colors.border).toHaveLength(10);
    expect(theme.other.accent).toBe(DAYSIDE.sky);
  });
});
