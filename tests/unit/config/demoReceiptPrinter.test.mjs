import { afterEach, expect, it } from 'vitest';
import { ThermalPrinterAdapter } from '../../../__backend/src/1_adapters/hardware/thermal-printer/ThermalPrinterAdapter.mjs';
import { createReceiptPrinter } from '../../../tools/config/demo-receipt-printer.mjs';

let printer;
afterEach(() => new Promise((done) => { printer.close(done); }));

it('is a healthy printer to the app, and takes a job', async () => {
  printer = createReceiptPrinter();
  await new Promise((done) => { printer.listen(0, '127.0.0.1', done); });
  const logger = { debug() {}, info() {}, warn() {}, error() {} };
  const adapter = new ThermalPrinterAdapter({ host: '127.0.0.1', port: printer.address().port, timeout: 2000 }, { logger, statusSettleMs: 10 });
  expect(await adapter.getStatus()).toMatchObject({ success: true, online: true, paperPresent: true, coverOpen: false, errors: [] });
  expect(await adapter.print({ items: [{ type: 'text', content: 'Honey toast' }] })).toMatchObject({ verified: true });
}, 15000);
