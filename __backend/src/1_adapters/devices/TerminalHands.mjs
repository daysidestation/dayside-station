/**
 * Reads and works the page of a terminal that reports in, for DeviceCommandService.
 *
 * The terminal knows places, keys and addresses. Finding a thing by its words or a selector is the script Android screens
 * get too (`pageHands`), sent from here, so it changes without installing anything on a terminal.
 */
import { lookScript, machinesScript, measureScript, testModeScript, whyNotTouched } from './pageHands.mjs';

const failed = error => ({ state: 'failed', error });

export class TerminalHands {
  #reports;

  /** @param {{ reports: { send(deviceId: string, action: string, params: object, options: object): Promise<object> }}} deps */
  constructor({ reports }) { this.#reports = reports; }

  /** Answers like `DeviceReportService.send`: a `state`, with a result or an error. */
  async run(deviceId, action, params, { timeoutMs }) {
    const send = (name, what) => this.#reports.send(deviceId, name, what, { timeoutMs });
    const look = async (what) => {
      const answer = await send('eval', { js: lookScript(what) });
      return answer.state === 'done' ? { found: answer.result?.value } : { answer };
    };
    if (action === 'page') {
      const { found, answer } = await look(params);
      if (answer) return answer;
      return Array.isArray(found?.controls) ? { state: 'done', result: found } : failed(whyNotTouched(found));
    }
    if (action === 'touch' && !params.at) {
      const { name, css, ...rest } = params;
      const { found, answer } = await look(css ? { css } : { wanted: name });
      if (answer) return answer;
      if (!found || found.error) return failed(whyNotTouched(found));
      const touched = await send('touch', { at: { x: found.x, y: found.y }, ...rest });
      return touched.state === 'done' ? { state: 'done', result: { touched: found.name } } : touched;
    }
    if (action === 'open') {
      const { test, ...rest } = params;
      const opened = await send('open', { ...rest, ...(test && { js: testModeScript() }) });
      if (opened.state === 'failed' && /^Somebody is using this screen/.test(opened.error ?? '')) return { state: 'in_use', reason: 'Somebody took the screen in the last five minutes' };
      return opened.state === 'done' && test ? { state: 'done', result: { ...opened.result, test: true } } : opened;
    }
    if (action === 'state' || action === 'move' || action === 'measure') {
      const answer = await send('eval', { js: action === 'measure' ? measureScript(params) : machinesScript(params) });
      if (answer.state !== 'done') return answer;
      const value = answer.result?.value;
      return value && !value.error ? { state: 'done', result: value } : failed(value?.error ?? 'The page could not be read');
    }
    return send(action, params);
  }
}
