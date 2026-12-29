import { houseFiles } from './houseFiles.mjs';

/**
 * The fifth set: a newspaper, a light and a call, in an installation of its own. The paper has
 * no sources, so nothing is fetched, written by a model or printed. No home automation is
 * connected, so the light answers `ok: false`. A call only reserves a screen that has nothing
 * to control; waking it is another request, which is not sent, and a call that expires by
 * itself after three minutes finds nothing to put back. An answer here says only that
 * the caller was let in.
 */
const CASES = ['member', 'anonymous'];
const paper = as => `ready-paper-${as}`;
const light = as => `light.ready_${as}`;
const screen = as => `ready-call-${as}`;
const post = (group, as, path, body) => ({ id: `${group}.${as}.target`, as, method: 'POST', path, body });

export const requests = CASES.flatMap(as => [
  post('newsreporter', as, `/newsreporter/${paper(as)}/run`, {}),
  post('home-toggle', as, '/home-dashboard/toggle', { entityId: light(as), desiredState: 'on' }),
  // A screen can be in one call, and a call lives in memory: each caller has a screen, each run starts anew.
  post('homeline', as, '/homeline/calls', { deviceId: screen(as), attemptId: 'ready-attempt', phonePeerId: 'ready-phone' }),
]);

export function prepare({ data }) {
  const { read, write, writeNew, addDevices } = houseFiles(data);
  // Every paper is a scheduled job too: once a year, like the one the installation has.
  write('newsreporter/config', { ...read('newsreporter/config'), ...Object.fromEntries(CASES.map(as => [paper(as), { schedule: '0 3 1 1 *', sources: [] }])) });
  // A room's own light is allowed as it is. Any other entity would be looked up first.
  writeNew('home/dashboard', { rooms: [{ id: 'ready-room', label: 'Sample', lights: CASES.map(as => ({ entity: light(as) })) }] });
  addDevices(CASES.map(screen));
}
