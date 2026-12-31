// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import createScheduleRouter from './schedule.mjs';

const app = express();
app.use('/schedule', createScheduleRouter({ lifePlanOperations: {
  readCeremonySchedule: () => [{ type: 'a</title><x>', level: 'b" c="d & e\r\nBEGIN:VEVENT\r\n', cadenceUnit: '<day>' }],
} }));

describe('ceremony schedule feeds', () => {
  it('escapes stored text in XML and RSS', async () => {
    for (const format of ['xml', 'rss']) {
      const { text } = await request(app).get(`/schedule/${format}`);
      expect(text, format).not.toMatch(/<x>|<X>|c="d|<day>/);
      expect(text, format).toContain('&amp;');
    }
  });

  it('keeps stored line breaks inside their calendar line', async () => {
    const { text } = await request(app).get('/schedule/ical');
    expect(text.split(/\r\n|\n/).filter((line) => line === 'BEGIN:VEVENT')).toHaveLength(1);
  });
});
