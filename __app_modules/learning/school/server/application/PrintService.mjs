/**
 * PrintService — a child prints their own worksheets, gated by a rolling page
 * quota with grown-up approval for anything over it (spec: the print feature).
 *
 * Orchestration only: the quota decision is the domain policy
 * (evaluatePrintQuota), the PDF bytes come from the worksheet renderer or a
 * PDF file, and the bytes go to the network printer via LaserPrinterAdapter.
 * This service wires those together and owns the log + pending queue.
 *
 * A "printable" is config-declared (school.yml `printables:`):
 *   { id, label, type: 'bank'|'pdf', bankId?|file?, subject? }
 * A `bank` printable renders an existing quiz bank as a worksheet; a `pdf`
 * printable prints a file from the data volume. Both resolve to {pdf, pageCount}.
 */
import { evaluatePrintQuota, DEFAULT_PRINT_POLICY, isAdult } from "../domain/index.mjs";
import { ValidationError, EntityNotFoundError } from '#domains/core/errors/index.mjs';
import { GuestForbiddenError } from "../domain/errors.mjs";
import { shortId } from '#system/utils/id.mjs';

export class PrintService {
  #config; #ds; #printer; #worksheet; #bankReader; #pdfReader; #userService; #logger; #now; #paperCertifyBank; #teacherGate;
  #approving = new Set();

  constructor({
    config, datastore, printerAdapter, worksheetRenderer, bankReader, pdfReader, userService,
    logger = console, now = () => Date.now(),
    // Optional paper-certification gate (spec §9/§11): async|sync
    // (bank) => {verdict, reasons}. Null (the default) leaves listPrintables
    // byte-for-byte unchanged — the legacy path the spec exempts.
    paperCertifyBank = null,
    // Optional console write gate (teacher-console spec §1): when present it
    // subsumes the plain adult check on approve/deny (role).
    teacherGate = null,
  }) {
    this.#config = config || {};
    this.#ds = datastore;
    this.#teacherGate = teacherGate;
    this.#printer = printerAdapter;
    this.#worksheet = worksheetRenderer;
    this.#bankReader = bankReader;
    this.#pdfReader = pdfReader;
    this.#userService = userService;
    this.#logger = logger;
    this.#now = now;
    this.#paperCertifyBank = paperCertifyBank;
  }

  get #policy() {
    return { ...DEFAULT_PRINT_POLICY, ...(this.#config.printing || {}) };
  }

  #printableDefs() {
    return Array.isArray(this.#config.printables) ? this.#config.printables : [];
  }

  #findPrintable(id) {
    return this.#printableDefs().find((p) => p.id === id) || null;
  }

  // The rule itself is `#domains/school/people.mjs` — the SAME predicate the
  // lifecycle sign-off and planning writes apply. It used to be written out
  // here, which is how the lifecycle routes came to ship without any copy of it.
  #isAdult(userId) {
    return isAdult({ roster: this.#userService.getHouseholdRoster(), userId, now: this.#now() });
  }

  /** Resolve a printable definition to {pdf, pageCount} for a student. */
  async #resolve(def, { studentName = null } = {}) {
    if (def.type === 'bank') {
      const bank = this.#bankReader.getBank(def.bankId);
      if (!bank) throw new EntityNotFoundError('bank', def.bankId);
      return this.#worksheet.renderBankWorksheet(bank, { studentName });
    }
    if (def.type === 'pdf') {
      const out = this.#pdfReader.read(def.file);
      if (!out?.pdf) throw new EntityNotFoundError('printable-file', def.file);
      return out;
    }
    throw new ValidationError(`unknown printable type: ${def.type}`);
  }

  /** Every printable with its resolved page count (for the picker). */
  async listPrintables() {
    const out = [];
    for (const def of this.#printableDefs()) {
      let pages = null;

      // Paper-certification gate (spec §9/§11): a `bank` printable whose bank
      // resolves but is incompatible with paper is excluded from the listing
      // and logged once. Only wired when a `paperCertifyBank` was injected;
      // `pdf` defs and banks that fail to resolve are untouched either way.
      if (def.type === 'bank' && this.#paperCertifyBank) {
        const bank = this.#bankReader.getBank(def.bankId);
        if (bank) {
          const result = await this.#paperCertifyBank(bank);
          if (result?.verdict === 'incompatible') {
            this.#logger.warn?.('print.printable-excluded', { printableId: def.id, bankId: def.bankId, reasons: result.reasons });
            continue;
          }
        }
      }

      try {
        const { pageCount } = await this.#resolve(def);
        if (Number.isInteger(pageCount) && pageCount > 0) pages = pageCount;
      } catch (error) {
        this.#logger.warn?.('school.print.printable-unavailable', { printableId: def.id, errorType: error?.name });
      }
      out.push({ id: def.id, label: def.label, type: def.type, subject: def.subject ?? null, pages, available: pages !== null });
    }
    return out;
  }

  /**
   * A read-only render of an authored printable — debt M6a: an approver
   * should be able to see the sheet before saying yes. Deliberately bare:
   * no quota check, no printer call, no print-log append, no pending-queue
   * write. Shares `#resolve` with `requestPrint`/`approve` so the preview is
   * byte-identical to what would actually print, minus the student-name
   * header (no `studentName` — the previewer isn't necessarily the printee).
   */
  async previewPrintable(printableId) {
    const def = this.#findPrintable(printableId);
    if (!def) throw new EntityNotFoundError('printable', printableId);
    const { pdf } = await this.#resolve(def, {});
    return { pdf, label: def.label };
  }

  /** A user's rolling-window usage (for the quota banner). */
  getQuota(userId) {
    const jobs = this.#ds.readPrintLog().filter((j) => j.userId === userId && j.delivery !== 'failed');
    const policy = this.#policy;
    const cutoff = this.#now() - policy.windowMinutes * 60000;
    const pagesInWindow = jobs.reduce((s, j) => {
      const at = Date.parse(j.at);
      return Number.isFinite(at) && at > cutoff ? s + (Number(j.pages) || 0) : s;
    }, 0);
    return {
      pagesInWindow,
      remaining: Math.max(0, policy.pagesPerWindow - pagesInWindow),
      pagesPerWindow: policy.pagesPerWindow,
      windowMinutes: policy.windowMinutes,
    };
  }

  #studentName(userId) {
    return this.#userService.getHouseholdRoster().find((r) => r.id === userId)?.name ?? null;
  }

  // The log is the durable attempt ledger. Reserve quota before sending.
  // A restart after reservation must never send an approval a second time.
  async #dispatch(pdf, options, entry) {
    const { attemptId, requestId } = entry;
    this.#ds.appendPrintLog({ ...entry, delivery: 'unknown' });
    const record = (delivery, jobId = null) => {
      try {
        this.#ds.recordPrintOutcome?.(attemptId, { delivery, jobId });
        if (requestId) {
          const pending = this.#ds.readPrintPending();
          this.#ds.savePrintPending(pending.map(row => row.id === requestId
            ? { ...row, attemptId, status: delivery === 'confirmed' ? 'sent' : delivery,
              delivery, sentAt: entry.at, approvedBy: entry.approvedBy } : row));
        }
      } catch (error) {
        this.#logger.warn?.('school.print.outcome-write-failed', { attemptId, delivery, code: error.code });
      }
      this.#logger.info?.('school.print.delivery', { attemptId, requestId, jobId, delivery });
    };
    let receipt;
    let observed;
    try {
      receipt = await this.#printer.printPdf(pdf, { ...options, onOutcome: ({ outcome, jobId }) => {
        if (observed === 'confirmed' || observed === 'failed') return;
        observed = outcome === 'completed' ? 'confirmed' : outcome === 'failed' ? 'failed' : 'unknown';
        record(observed, jobId);
      } });
    } catch (error) {
      // A broken connection may follow transmission. Only a definite
      // preflight refusal releases the reservation immediately.
      const refused = ['INVALID_DOCUMENT', 'PRINT_FORMAT_UNSUPPORTED', 'PRINT_VALIDATE_FAILED'].includes(error?.code)
        || error?.code?.startsWith('RASTERIZE_');
      this.#logger.warn?.('school.print.dispatch-error', { attemptId, code: error?.code });
      receipt = refused ? { ok: false } : null;
    }
    const delivery = receipt?.ok === false ? 'failed' : receipt?.ok === true ? 'sent' : 'unknown';
    if (!observed) record(delivery, receipt?.jobId ?? null);
    return { decision: observed ?? delivery, attemptId, pages: entry.pages };
  }

  #requests() {
    const rows = this.#ds.readPrintPending();
    const attempts = new Map(this.#ds.readPrintLog().filter(job => job.requestId).map(job => [job.requestId, job]));
    return rows.map(row => {
      const job = attempts.get(row.id);
      if (!job) return row;
      const delivery = job.delivery ?? 'unknown';
      return { ...row, delivery, status: delivery === 'confirmed' ? 'sent' : delivery };
    });
  }

  /**
   * Request a print. Under quota → prints and logs; over quota → files a
   * pending approval request; oversized → denied. Guests cannot print.
   *
   * @returns {Promise<{decision:'confirmed'|'sent'|'failed'|'unknown'|'approval'|'deny', pages:number, remaining?:number, requestId?:string, reason?:string}>}
   */
  async requestPrint({ userId = null, printableId, copies = 1 }) {
    if (!userId) throw new GuestForbiddenError('Sign in to print');
    const def = this.#findPrintable(printableId);
    if (!def) throw new EntityNotFoundError('printable', printableId);

    const nCopies = Math.max(1, Math.min(10, Number(copies) || 1));
    const { pdf, pageCount } = await this.#resolve(def, { studentName: this.#studentName(userId) });
    const pages = pageCount * nCopies;

    const recentJobs = this.#ds.readPrintLog().filter((j) => j.userId === userId && j.delivery !== 'failed');
    const verdict = evaluatePrintQuota({ recentJobs, pages, now: this.#now(), policy: this.#policy });

    if (verdict.decision === 'deny') {
      this.#logger.warn?.('school.print.denied', { learnerId: userId, printableId, pages, reason: verdict.reason });
      return { decision: 'deny', pages, reason: verdict.reason };
    }

    if (verdict.decision === 'approval') {
      const req = {
        id: `pr_${shortId(8)}`,
        at: new Date(this.#now()).toISOString(),
        userId, printableId, copies: nCopies, pages,
        label: def.label,
        status: 'pending',
      };
      this.#ds.savePrintPending([...this.#ds.readPrintPending(), req]);
      this.#logger.info?.('school.print.approval-requested', { requestId: req.id, learnerId: userId, printableId, pages });
      return { decision: 'approval', pages, requestId: req.id, reason: verdict.reason };
    }

    this.#ds.readPrintPending();
    const result = await this.#dispatch(pdf, {
      jobName: `${def.label} — ${this.#studentName(userId) || userId}`, user: userId, copies: nCopies,
    }, { attemptId: shortId(24), at: new Date(this.#now()).toISOString(), userId, printableId, pages, label: def.label });
    return { ...result, remaining: Math.max(0, this.#policy.pagesPerWindow - verdict.pagesInWindow - (result.decision === 'failed' ? 0 : pages)) };
  }

  /** Pending approval requests (for the parent surface). */
  listPending() {
    return this.#requests().filter((r) => r.status === 'pending');
  }

  /** A grown-up approves a request and the learner receives a sent status. */
  async approve({ requestId, approver }) {
    if (this.#teacherGate) this.#teacherGate.assert({ userId: approver, action: 'print.approve', context: { requestId } });
    else if (!this.#isAdult(approver)) throw new GuestForbiddenError('Only a grown-up can approve a print');
    const req = this.#requests().find((r) => r.id === requestId && r.status === 'pending');
    if (!req) throw new EntityNotFoundError('print-request', requestId);
    if (this.#approving.has(requestId)) throw new ValidationError('This print request is already being approved.');
    this.#approving.add(requestId);
    try {
      const def = this.#findPrintable(req.printableId);
      if (!def) throw new EntityNotFoundError('printable', req.printableId);
      const { pdf } = await this.#resolve(def, { studentName: this.#studentName(req.userId) });
      if (!this.#requests().some(row => row.id === requestId && row.status === 'pending')) {
        throw new EntityNotFoundError('print-request', requestId);
      }
      return await this.#dispatch(pdf, {
        jobName: `${def.label} — ${this.#studentName(req.userId) || req.userId} (approved)`,
        user: req.userId, copies: req.copies,
      }, { attemptId: `approval-${requestId}`, requestId, at: new Date(this.#now()).toISOString(),
        userId: req.userId, printableId: req.printableId, pages: req.pages, label: def.label, approvedBy: approver });
    } finally {
      this.#approving.delete(requestId);
    }
  }

  /**
   * A grown-up denies a pending request: print nothing, but KEEP the row as
   * a `denied` record (advocacy: the child who asked must be able to see the
   * outcome — a vanished request reads as "lost", not "answered"). Denied
   * rows older than 30 days are pruned on the same write.
   */
  async deny({ requestId, approver }) {
    if (this.#teacherGate) this.#teacherGate.assert({ userId: approver, action: 'print.deny', context: { requestId } });
    else if (!this.#isAdult(approver)) throw new GuestForbiddenError('Only a grown-up can deny a print');
    if (this.#approving.has(requestId)) throw new ValidationError('This print request is already being approved.');
    const pending = this.#requests();
    const req = pending.find((r) => r.id === requestId && r.status === 'pending');
    if (!req) throw new EntityNotFoundError('print-request', requestId);
    const deniedAt = new Date(this.#now()).toISOString();
    const cutoff = this.#now() - 30 * 86400000;
    const next = pending
      .map((r) => (r.id === requestId ? { ...r, status: 'denied', deniedBy: approver, deniedAt } : r))
      .filter((r) => r.status !== 'denied' || Date.parse(r.deniedAt ?? deniedAt) >= cutoff);
    this.#ds.savePrintPending(next);
    this.#logger.info?.('school.print.denied-by-parent', { requestId, approver, learnerId: req.userId });
    return { decision: 'denied' };
  }

  /**
   * One learner's own requests, newest first, so the
   * child's Print Center can answer "what happened to my ask?".
   */
  listRequestsFor(userId) {
    return this.#requests()
      .filter((r) => r.userId === userId)
      .sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
  }
}

export default PrintService;
