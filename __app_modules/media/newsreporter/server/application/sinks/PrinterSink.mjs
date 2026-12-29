import { ISink } from "../ports/ISink.mjs";
import { readPrintOutcome } from '#domains/core/utils/printOutcome.mjs';

/**
 * Printer sink (application glue).
 *
 * Renders report sections into a print job and hands it to a thermal printer.
 * It imports neither: the renderer and the printer registry are injected by
 * the composition root (`server/composition.mjs` through
 * `NewsReporterContainer`), so this file depends only on the sink port and a
 * domain read of the printer's answer.
 *
 * The result's `status` says whether the sink did its work. It does not say
 * that paper came out: `detail.dispatched` and `detail.confirmed` carry those
 * two facts apart. A dry run is `ok` with `dispatched: false`.
 *
 * @implements {import('#apps/newsreporter/ports/ISink.mjs').ISink}
 */
export class PrinterSink extends ISink {
  #renderer;
  #printerRegistry;
  #logger;

  /**
   * @param {{ renderer: object, printerRegistry: { resolve: Function }, logger?: object }} deps
   */
  constructor({ renderer, printerRegistry, logger } = {}) {
    super();
    if (!renderer) throw new Error('PrinterSink requires a renderer');
    if (!printerRegistry) throw new Error('PrinterSink requires a printerRegistry');
    this.#renderer = renderer;
    this.#printerRegistry = printerRegistry;
    this.#logger = logger || console;
  }

  /**
   * Render sections and print them (or preview when ctx.dryRun).
   * @param {Array} sections validated report sections
   * @param {object} cfg sink config block ({ template, printer })
   * @param {object} ctx run context ({ dryRun, printerOverride, ... })
   * @returns {Promise<{ status: 'ok'|'error', detail: { dispatched: boolean, confirmed: boolean, dryRun?: boolean, preview?: string } }>}
   */
  async emit(sections, cfg = {}, ctx = {}) {
    const job = this.#renderer.render(sections, cfg.template, ctx);

    if (ctx.dryRun) {
      return {
        status: 'ok',
        detail: {
          preview: this.#renderer.renderText(sections, cfg.template, ctx),
          dryRun: true,
          dispatched: false,
          confirmed: false,
        },
      };
    }

    const printerName = ctx.printerOverride ?? cfg.printer;
    // resolve() may throw on misconfig — let it propagate (the only throw path).
    const printer = this.#printerRegistry.resolve(printerName);

    // The thermal adapter answers a claim tier; anything else may still
    // answer a plain boolean. Port 9100 gives no per-job acknowledgment, so a
    // dispatched job with no answer is the ordinary case: it counts as the
    // sink having done its work (see readPrintOutcome) and is sent once, never
    // again. Only a reported fault, or never dispatching at all, is an error.
    // What is known about paper goes out in `detail`, apart from `status`.
    const outcome = await printer.print(job);
    const { printed, dispatched, confirmed } = readPrintOutcome(outcome);
    const level = printed && confirmed ? 'info' : 'warn';
    this.#logger[level]?.('newsreporter.sink.emit', {
      type: 'printer',
      printer: printerName,
      status: printed ? 'ok' : 'error',
      dispatched,
      confirmed,
    });

    return { status: printed ? 'ok' : 'error', detail: { dispatched, confirmed } };
  }
}
