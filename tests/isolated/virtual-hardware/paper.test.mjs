// @vitest-environment node
// What comes out of the virtual printers, and what the apps that print say when
// a printer is out of paper or away. The apps' own services do the printing.
import { afterEach, beforeEach, expect, it } from 'vitest';
import path from 'node:path';
import { ThermalPrinterRegistry } from '#adapters/hardware/thermal-printer/index.mjs';
import { VirtualLaserPrinterAdapter } from '#adapters/hardware/laser-printer/VirtualLaserPrinterAdapter.mjs';
import { MarketPrinter } from '../../../__app_modules/money/economy/server/adapters/market/MarketPrinter.mjs';
import { ReadPrinterHealth } from '../../../__app_modules/learning/school/server/application/usecases/ReadPrinterHealth.mjs';
import { VirtualSchoolDeviceConsole } from '../../../__app_modules/learning/school/server/application/services/VirtualSchoolDeviceConsole.mjs';
import { quiet, virtualHouse } from './virtualHouse.mjs';

const PDF = Buffer.from('%PDF-1.4\n/Type /Page \n%%EOF');
let house; let laser; let voucher; let school;
beforeEach(async () => {
  school = null;
  house = await virtualHouse({ school: () => school });
  laser = new VirtualLaserPrinterAdapter({ captureDir: path.join(house.dataDir, 'laser'), logger: quiet });
  school = new VirtualSchoolDeviceConsole({ laserPrinter: laser, thermalPrinter: house.receiptPrinter });
  const printerRegistry = new ThermalPrinterRegistry({ logger: quiet });
  printerRegistry.register('kitchen', house.receiptPrinter, { isDefault: true });
  const market = new MarketPrinter({ printerRegistry, logger: quiet });
  voucher = () => market.print([{ text: 'Film night', style: 'title' }], { kind: 'voucher', id: 'v1' });
});
afterEach(() => house.close());
const fault = (device, id) => house.hardware.setFault({ device, fault: id });

it('shows what came out, with an address to open it at', async () => {
  expect(house.device('receipt-printer')).toMatchObject({ name: 'Receipt printer', connected: true, reading: 'Nothing came out yet', output: [], actions: [] });
  expect(await voucher()).toMatchObject({ ok: true });
  await laser.printPdf(PDF, { jobName: 'Stems' });
  expect(house.device('receipt-printer')).toMatchObject({ reading: null, output: [{ id: 'receipt_0001', label: 'Film night', href: '/api/v1/school/devices/captures/thermal/receipt_0001?format=text' }] });
  expect(house.device('paper-printer').output).toMatchObject([{ label: 'Stems', href: '/api/v1/school/devices/captures/laser/job_0001' }]);
});

it('refuses a receipt with no paper or no printer, and prints again once it is mended', async () => {
  fault('receipt-printer', 'paper-out');
  expect(await voucher()).toEqual({ ok: false, error: 'no_paper' });
  fault('receipt-printer', 'disconnected');
  expect(await voucher()).toMatchObject({ ok: false });
  expect(house.device('receipt-printer')).toMatchObject({ connected: false, output: [] });
  fault('receipt-printer', null);
  expect(await voucher()).toMatchObject({ ok: true });
});

it('tells School why no worksheet comes out, and lets the waiting ones out', async () => {
  const health = new ReadPrinterHealth({ printer: laser, logger: quiet });
  fault('paper-printer', 'paper-out');
  expect(await health.execute()).toMatchObject({ healthy: false, sentence: expect.stringContaining('out of paper') });
  await laser.printPdf(PDF);
  expect(house.device('paper-printer').output).toEqual([]);
  fault('paper-printer', null);
  expect(await health.execute()).toMatchObject({ healthy: true });
  expect(house.device('paper-printer').output).toHaveLength(1);
  fault('paper-printer', 'disconnected');
  await expect(laser.printPdf(PDF)).rejects.toMatchObject({ code: 'PRINT_SEND_FAILED' });
});

it('mends a printer by itself, and with "Stop everything"', async () => {
  fault('receipt-printer', 'paper-out');
  house.clock.pass(16 * 60_000);
  expect(await voucher()).toMatchObject({ ok: true });
  fault('receipt-printer', 'paper-out');
  house.hardware.stop();
  expect(await voucher()).toMatchObject({ ok: true });
});
