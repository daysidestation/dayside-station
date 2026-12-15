import { inDaysideShell } from '../../../../../frontend/src/lib/daysideKiosk.js';

export { inDaysideShell };

/**
 * Call one of the piano tablet's page tools (`window.dayside.piano.<method>`)
 * and answer in the shape of a fetch Response. Off the tablet there is no such
 * tool and this throws, so callers report the tool as unavailable.
 */
export async function pianoToolResponse(method, args = []) {
  const page = inDaysideShell() && window.dayside?.deviceId === 'piano' ? window.dayside.piano : null;
  const body = await page?.[method]?.(...args);
  if (!body) throw new Error('Piano page tool unavailable');
  return { ok: body.ok === true, status: body.ok === true ? 200 : 409, json: async () => body };
}
