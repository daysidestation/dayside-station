import { describe, expect, it } from 'vitest';
import { createCanvas } from 'canvas';
import { draw as drawPhoto } from '../../../../__app_modules/household/screens/server/rendering/eink/widgets/PhotoWidget.mjs';
import { draw as drawSchedule } from '../../../../__app_modules/household/screens/server/rendering/eink/widgets/ScheduleWidget.mjs';
import { DEFAULT_THEME } from '../../../../__app_modules/household/screens/server/rendering/eink/einkTheme.mjs';

// IF10.5: a panel says when something is missing. Sample rows are marked, and an empty day is not a missing feed.
const box = { x: 0, y: 0, w: 600, h: 400 };
function texts(draw, data) {
  const ctx = createCanvas(600, 400).getContext('2d');
  const seen = [];
  const fillText = ctx.fillText.bind(ctx);
  ctx.fillText = (text, ...rest) => { seen.push(String(text)); fillText(text, ...rest); };
  draw(ctx, box, data, DEFAULT_THEME);
  return seen;
}

describe('IF10.5: e-ink widgets without their assets', () => {
  it('a photo that did not load draws a placeholder and no caption', () => {
    const before = { photo: { title: 'Lake', date: '2026-08-20', imageUrl: '/photo.jpg' } };
    const data = structuredClone(before);
    expect(texts(drawPhoto, data)).toEqual(['No photo available']);
    expect(data).toEqual(before);
    expect(texts(drawPhoto, { photo: { ...before.photo, imageEl: createCanvas(20, 20) } })).toEqual(['Lake', '2026-08-20']);
  });

  it('a missing schedule feed is marked as a stub; an empty day draws no sample rows', () => {
    const missing = texts(drawSchedule, {});
    expect(missing).toEqual(expect.arrayContaining(['STUB', 'Workout']));
    const empty = texts(drawSchedule, { schedule: { blocks: [] } });
    expect(empty).not.toContain('STUB');
    expect(empty).not.toContain('Workout');
  });
});
