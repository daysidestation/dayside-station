// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { createPrinterRouter } from './printer.mjs';
import { readPrintOutcome } from '#domains/core/utils/printOutcome.mjs';
import { PrinterControlService } from '#apps/printer/PrinterControlService.mjs';
import { createPrintImagePolicy } from '#adapters/hardware/thermal-printer/printImagePolicy.mjs';

let base; let images; let outside;
beforeAll(() => {
  base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'print-images-')));
  images = path.join(base, 'img');
  outside = path.join(base, 'elsewhere');
  mkdirSync(path.join(images, 'cards'), { recursive: true });
  mkdirSync(outside);
  writeFileSync(path.join(images, 'cards', 'a.png'), 'x');
  writeFileSync(path.join(outside, 'b.png'), 'x');
  symlinkSync(path.join(outside, 'b.png'), path.join(images, 'link.png'));
});

function harness(isAllowedImagePath = createPrintImagePolicy({ roots: [images] })) {
  const adapter = {
    createImagePrint: vi.fn(file => ({ items: [{ type: 'image', path: file }] })),
    print: vi.fn(async () => true),
  };
  const fleet = { list: () => [], resolve: () => adapter };
  const app = express();
  app.use(express.json());
  app.use(createPrinterRouter({ printerService: new PrinterControlService({ fleet, readPrintOutcome, isAllowedImagePath }) }));
  return { app, adapter };
}

const refused = () => [path.join(outside, 'b.png'), path.join(images, '..', 'elsewhere', 'b.png'),
  path.join(images, 'link.png'), path.join(outside, 'missing.png'), `${images}-other/a.png`, images, 42];

describe('printer image sources', () => {
  it('prints a picture from an image folder', async () => {
    const { app, adapter } = harness();
    const file = path.join(images, 'cards', 'a.png');
    await request(app).post('/image').send({ path: file }).expect(200);
    await request(app).post('/print').send({ items: [{ type: 'image', path: file }] }).expect(200);
    expect(adapter.print).toHaveBeenCalledTimes(2);
  });

  it('refuses any other source on both routes', async () => {
    const { app, adapter } = harness();
    for (const file of refused()) {
      await request(app).post('/image').send({ path: file }).expect(400);
      await request(app).post('/print').send({ items: [{ type: 'text', content: 'a' }, { type: 'image', path: file }] }).expect(400);
    }
    expect(adapter.print).not.toHaveBeenCalled();
  });

  it('refuses every picture when no image folder is configured', async () => {
    const { adapter } = harness();
    const bare = express();
    bare.use(express.json());
    bare.use(createPrinterRouter({ printerService: new PrinterControlService({
      fleet: { list: () => [], resolve: () => adapter }, readPrintOutcome }) }));
    await request(bare).post('/image').send({ path: path.join(images, 'cards', 'a.png') }).expect(400);
  });
});
