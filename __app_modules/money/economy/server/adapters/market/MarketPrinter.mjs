import { createTempDir, writeBinaryExclusive, deleteDirAsync } from '#system/utils/FileIO.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cashNote } from './cashNote.mjs';

/**
 * Prints market instruments (certificates, vouchers) on a thermal printer
 * from the registry. A print counts only when the job was dispatched and the
 * printer did not report a fault: money is never debited without paper.
 */
const STYLE = {
  title: { align: 'center', size: { width: 2, height: 2 }, style: { bold: true } },
  big: { align: 'center', size: { width: 3, height: 3 }, style: { bold: true } },
  small: { align: 'center', font: 'b' },
};

export function instrumentPrintJob(lines, { id }) {
  const items = [];
  for (const l of lines) {
    if (l.style === 'qr') { items.push({ type: 'space', lines: 1 }, { type: 'qrcode', content: l.text, align: 'center', size: 8 }, { type: 'space', lines: 1 }); continue; }
    items.push({ type: 'text', content: l.text, align: 'center', ...(STYLE[l.style] || {}) });
  }
  items.push({ type: 'space', lines: 2 }, { type: 'cut' });
  return { jobName: `economy-${id}`, items };
}

export class MarketPrinter {
  #registry; #logger; #default; #timezone;

  constructor({ printerRegistry, timezone = "UTC", defaultPrinter = null, logger = null }) {
    this.#timezone = timezone; this.#registry = printerRegistry; this.#default = defaultPrinter; this.#logger = logger;
  }

  async print(lines, { printer = null, kind, id, note }) {
    let device;
    try { device = this.#registry.resolve(printer || this.#default); } catch (e) { return { ok: false, error: `no printer: ${e.message}` }; }
    let res;
    if (kind === 'certificate' && note) {
      const dir = await createTempDir(join(tmpdir(), 'cash-note-'));
      try {
        const path = join(dir, 'note.png');
        const token = lines.find(l => l.style === 'qr').text;
        writeBinaryExclusive(path, cashNote({ ...note, id, token, timezone: this.#timezone }), { mode: 0o600 });
        res = await device.print({ jobName: 'economy-' + id, items: [
          // The roll runs left to right across the note. Pad the left
          // edge and let the thermal adapter feed and cut automatically.
          { type: 'space', lines: 2 },
          { type: 'image', path, width: 576, align: 'center' },
        ] });
      } finally {
        // Cleanup must never turn a dispatched certificate into a refund.
        await deleteDirAsync(dir, { force: true }).catch(() => this.#logger?.warn?.('economy.note.cleanup', { id }));
      }
    } else {
      res = await device.print(instrumentPrintJob(lines, { id }));
    }
    const ok = res === true || (res?.dispatched === true && res.verification !== 'faulted');
    this.#logger?.info?.('economy.print', { kind, id, ok, verification: res?.verification ?? null });
    return ok ? { ok: true, verification: res?.verification ?? null } : { ok: false, error: res?.faults?.join(', ') || res?.verification || 'not printed' };
  }
}
