/**
 * What goes on paper: the receipt printer, and the printer for worksheets. The
 * printers themselves are School's stand-ins, which keep what came out. This
 * file only shows their paper and breaks them.
 */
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

export const PAPER_KINDS = [receiptPrinter, paperPrinter];
