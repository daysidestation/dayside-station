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
import { OmrFirmwareGateway } from '#adapters/hardware/firmware/EventBusFirmwareRelayGateways.mjs';
import { createOmrRelay } from '#apps/hardware/omrRelay.mjs';
import { decodeQuizSheet } from '../../../__app_modules/learning/school/server/application/quizzes/quizScanRecorder.mjs';
import { quiet, virtualHouse } from './virtualHouse.mjs';

const PDF = Buffer.from('%PDF-1.4\n/Type /Page \n%%EOF');
const question = (right) => ({ options: ['A', 'B', 'C'].map((letter) => ({ letter, correct: letter === right })) });
const SHEET = { id: 'science/botany/ws-1', title: 'Stems, for Robin', omr: { cardId: '0012345', rowRange: { start: 24 } }, questions: [question('B'), question('A'), question('C')] };
let house; let laser; let voucher; let school;
beforeEach(async () => {
  school = null;
  house = await virtualHouse({ school: () => school });
  laser = new VirtualLaserPrinterAdapter({ captureDir: path.join(house.dataDir, 'laser'), logger: quiet });
  school = new VirtualSchoolDeviceConsole({ laserPrinter: laser, thermalPrinter: house.receiptPrinter, getSheet: async (id) => (id === SHEET.id ? SHEET : null) });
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

it('feeds the card of a printed worksheet to the reader, filled in as chosen', async () => {
  const read = [];
  createOmrRelay({ relayGateway: new OmrFirmwareGateway({ eventBus: house.eventBus }), dayLog: { append: async () => {} }, logger: quiet });
  house.eventBus.subscribe('omr', ({ event, marks }) => read.push({ event, ...decodeQuizSheet(marks) }));
  await house.hardware.look();
  expect(house.device('answer-card-reader')).toMatchObject({ actions: [], reading: 'Print a worksheet in School first' });

  await laser.printPdf(PDF, { jobName: `school-stems-${SHEET.id}` });
  await laser.printPdf(PDF, { jobName: 'A maze' });
  await house.hardware.look();
  expect(house.device('paper-printer').output.map(({ label }) => label)).toEqual(['A maze', 'Stems, for Robin']);
  const feed = (values) => house.hardware.run({ device: 'answer-card-reader', action: 'feed', values });
  expect(feed({ sheet: SHEET.id, answers: 'right' }).recent[0].text).toBe('Answer card reader: read Stems, for Robin, all right');
  feed({ sheet: SHEET.id, answers: 'one-wrong' });
  feed({ sheet: SHEET.id, answers: 'blank' });
  expect(feed({ sheet: 'science/botany/ws-2', answers: 'right' })).toEqual({ refused: 'bad_value' });
  expect(read).toEqual([
    { event: 'sheet', testId: '0012345', answers: { 24: 'B', 25: 'A', 26: 'C' } },
    { event: 'sheet', testId: '0012345', answers: { 24: 'A', 25: 'A', 26: 'C' } },
    { event: 'sheet', testId: '0012345', answers: {} },
  ]);
});
