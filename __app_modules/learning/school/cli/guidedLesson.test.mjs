import { it, expect } from 'vitest';
import { main } from './guidedLesson.mjs';
import { fixture } from '../server/domain/guidedLesson/fixture.mjs';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

it('validates, previews deterministically and inventories pending media', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'guided-'));
  try {
    const lesson = fixture().lessons[0];
    lesson.journey[0].media = 'track-9';
    lesson.steps[0].items.push(...['alt', 'third'].map((id) => ({ id, prompt: id, answer: id })));
    const file = path.join(dir, 'a.yml');
    writeFileSync(file, JSON.stringify(lesson));
    const output = [];
    for (const command of ['validate', 'preview', 'preview', 'media'])
      expect(await main([command, file, '--seed', '42'], (line) => output.push(line))).toBe(0);
    expect(output[1]).toEqual(output[2]);
    const order = (line) => JSON.parse(line).map((i) => i.id);
    expect(order(output[1])).toEqual(['third', 'alt', 'test']);
    await main(['preview', file, '--seed', '43'], (line) =>
      expect(order(line)).toEqual(['test', 'alt', 'third']),
    );
    expect(output[1]).toContain('Sample');
    expect(output[3]).toContain('track-9');
    expect(JSON.parse(output[0]).pages).toEqual({ 'Workbook 22': 1 });
    expect(JSON.parse(output[3]).segments).toContainEqual({ language: 'ko', text: '당연하지.' });
  } finally {
    rmSync(dir, { recursive: true });
  }
});
