// @vitest-environment node
import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createPrinterRouter } from './printer.mjs';

const app = express();
app.use(express.json());
app.use(createPrinterRouter({ printerService: { locationError: () => null } }));

describe('printer POST without a body', () => {
  it.each([['/text', 'Text is required'], ['/image', 'Image path is required']])('%s answers 400', async (route, error) => {
    const res = await request(app).post(route).expect(400);
    expect(res.body).toEqual({ error });
  });
});
