/**
 * The Agenda live tests write series, guests and menus. They may only do that
 * on a shadow data tree: a server started with DAYSIDE_DATA_PATH, no
 * DAYSIDE_BASE_PATH, and the marker system/config/shadow.yml in that tree. The server says which tree it reads at
 * GET /api/v1/admin/content/agendas/_environment; anything but 'shadow' stops
 * the run before the first write.
 */
export const ENVIRONMENT_PATH = '/api/v1/admin/content/agendas/_environment';

function refuse(reason) {
  return new Error(
    `Refusing to run the Agenda live tests: ${reason}. `
    + 'Start one backend from this branch with DAYSIDE_DATA_PATH set to a marked shadow data tree '
    + '(system/config/shadow.yml) and DAYSIDE_BASE_PATH unset (see tests/live/flow/agenda/agendaTest.mjs).',
  );
}

export async function assertShadowDataRoot({ baseURL, token, fetch: fetcher = globalThis.fetch } = {}) {
  if (!baseURL) {
    throw refuse('BASE_URL is not set');
  }
  if (!token) {
    throw refuse('no token to ask the server with');
  }
  const url = new URL(ENVIRONMENT_PATH, baseURL);
  let response;
  try {
    response = await fetcher(url, { headers: { Authorization: `Bearer ${token}` }, redirect: 'error' });
  } catch (error) {
    throw refuse(`the server could not be asked which data it reads (${error.message})`);
  }
  if (!response.ok) {
    throw refuse(`${ENVIRONMENT_PATH} answered ${response.status}`);
  }
  let body;
  try {
    body = await response.json();
  } catch {
    throw refuse(`${ENVIRONMENT_PATH} did not answer JSON`);
  }
  if (body?.dataRoot !== 'shadow') {
    throw refuse(`the server reads ${JSON.stringify(body?.dataRoot ?? null)} data, not a shadow tree`);
  }
  return body;
}
