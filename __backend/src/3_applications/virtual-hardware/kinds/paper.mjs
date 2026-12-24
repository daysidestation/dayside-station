/**
 * What goes on paper: the receipt printer, the printer for worksheets, and the
 * reader that a filled in answer card is fed to. The printers themselves are
 * School's stand-ins, which keep what came out and know which answers are
 * right. This file shows their paper, breaks them, and feeds the reader.
 */
import { choice } from './values.mjs';

const PLACE = 'Printers and answer sheets';
const SHOWN = 8;
/** A fault as the printer's stand-in calls it. */
const TROUBLE = { disconnected: 'offline', 'paper-out': 'paper-out' };

const printedOn = (school, paper) => school.listCaptures().filter(({ kind }) => kind === paper);

const printer = ({ kind, name, paper, titleOf, addressOf }) => ({
  kind, place: PLACE, apps: ['School'], faults: ['paper-out', 'disconnected'],
  devices: ({ school }) => (school?.[paper] ? [{ id: kind, name, school, here: true, now: printedOn(school, paper).length ? null : 'Nothing came out yet' }] : []),
  actions: () => [],
  breaks: ({ school }, fault) => { school.setFault(paper, fault ? TROUBLE[fault] : null); },
  output: ({ school }) => printedOn(school, paper).slice(0, SHOWN)
    .map((each) => ({ id: each.id, label: titleOf(each), at: each.at, href: `/api/v1/school/devices/captures/${paper}/${each.id}${addressOf(each)}` })),
});

export const receiptPrinter = printer({
  kind: 'receipt-printer', name: 'Receipt printer', paper: 'thermal',
  titleOf: ({ title }) => title?.trim() || 'Receipt', addressOf: ({ picture }) => (picture ? '?format=image' : '?format=text'),
});

export const paperPrinter = printer({
  kind: 'paper-printer', name: 'Paper printer', paper: 'laser',
  titleOf: ({ title }) => title, addressOf: () => '',
});

const FILLED = [
  { id: 'right', label: 'All right', said: 'all right', card: {} },
  { id: 'one-wrong', label: 'One wrong', said: 'one wrong', card: { wrong: 1 } },
  { id: 'blank', label: 'Left blank', said: 'left blank', card: { blank: true } },
];

export const answerCardReader = {
  kind: 'answer-card-reader', place: PLACE, apps: ['School'], faults: ['disconnected'],
  look: ({ school }) => school?.lookUpSheets(),
  devices: ({ school }) => (school?.laser ? [{
    id: 'answer-card-reader', name: 'Answer card reader', reader: 'virtual-reader', school, sheets: school.printedSheets(),
    now: school.printedSheets().length ? null : 'Print a worksheet in School first',
  }] : []),
  actions: ({ sheets }) => (sheets.length ? [{
    id: 'feed', label: 'Feed the card', type: 'event',
    values: [choice('sheet', 'Worksheet', sheets.map(({ id, title }) => ({ id, label: title }))), choice('answers', 'Answers', FILLED.map(({ id, label }) => ({ id, label })))],
    describe: ({ sheet, answers }) => `read ${sheets.find(({ id }) => id === sheet).title}, ${FILLED.find(({ id }) => id === answers).said}`,
    perform({ device, values, say }) {
      say({ as: 'sheet', marks: device.school.fillIn(values.sheet, FILLED.find(({ id }) => id === values.answers).card) });
    },
  }] : []),
};

export const PAPER_KINDS = [receiptPrinter, paperPrinter, answerCardReader];
