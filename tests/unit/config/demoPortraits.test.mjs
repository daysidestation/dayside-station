/** The demo people's portraits, asked for the way every app asks for them. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import yaml from 'js-yaml';
import { createStaticApiRouter } from '../../../__backend/src/5_composition/modules/staticApi.mjs';
import { seedPortraits } from '../../../tools/config/demo/portraits.mjs';

const template = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../__docs/configuration/demo/data/household/household.example.yml');
const { users: ids } = yaml.load(fs.readFileSync(template, 'utf8').replace(/\{\{\w+\}\}/g, 'demo'));
const users = ids.map((id) => ({ id, name: id }));
const logger = { debug() {}, info() {}, warn() {}, error() {} };
let mediaDir;
beforeEach(() => { mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-portraits-')); });
afterEach(() => fs.rmSync(mediaDir, { recursive: true, force: true }));

it('serves a different, drawable portrait for everyone in the demo household', async () => {
  expect(await seedPortraits({ mediaDir, users })).toEqual({ portraits: users.length + 1 });
  const app = express().use('/static', createStaticApiRouter({ imgBasePath: path.join(mediaDir, 'img'), logger }));
  const seen = new Set();
  for (const { id } of users) {
    for (const query of ['', '?w=64']) {
      const response = await request(app).get(`/static/img/users/${id}${query}`);
      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toContain('image/svg+xml');
      expect(new Resvg(response.body.toString('utf8')).render().width).toBe(256);
      seen.add(response.body.toString('utf8'));
    }
  }
  expect(seen.size).toBe(users.length);
});

it('keeps a picture somebody already chose, and writes nothing on a dry run', async () => {
  await seedPortraits({ mediaDir, users, dryRun: true });
  expect(fs.readdirSync(mediaDir)).toEqual([]);
  const folder = path.join(mediaDir, 'img/users');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, `${users[0].id}.png`), 'theirs');
  await seedPortraits({ mediaDir, users });
  expect(fs.readdirSync(folder)).toHaveLength(users.length + 1);
  expect(fs.existsSync(path.join(folder, `${users[0].id}.svg`))).toBe(false);
});
