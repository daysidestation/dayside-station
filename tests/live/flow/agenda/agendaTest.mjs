/*
 * Agenda live tests: they run ONLY against a shadow data tree.
 *
 * The fixture asks GET /api/v1/admin/content/agendas/_environment first and
 * throws unless the server answers {dataRoot: 'shadow'}. A server answers
 * that only when, at boot, DAYSIDE_DATA_PATH was set, DAYSIDE_BASE_PATH was
 * unset or empty, and the data directory holds the marker file
 * system/config/shadow.yml. So these tests never create series, guests or
 * menus in the household's own tree, which has no marker.
 *
 * The docker test compose (tools/docker/docker-compose.test.yml) sets
 * DAYSIDE_DATA_PATH, but a container always reads its own /usr/src/app/data
 * and ignores it, so a container reports 'household' and these tests refuse it.
 *
 * How to run:
 *   1. Stop the dev server. A backend is a live household controller (it calls
 *      Home Assistant, opens sockets, drives screens); never run a second one
 *      beside it, on any port.
 *   2. Make a shadow tree: a copy of a data directory (system/config, the
 *      household's config, people and any content the tests name). In the
 *      copy's config, REMOVE Home Assistant, MQTT and every device, screen and
 *      hardware integration, and their auth. The marker does not disarm
 *      anything: a backend started on a copy that still names the house's
 *      Home Assistant, MQTT broker or devices will act on the house.
 *   3. Mark it: create <shadow data dir>/system/config/shadow.yml (any content,
 *      e.g. `shadow: true`). Never put that file in the household's tree.
 *   4. Start ONE backend from this branch on it. The backend also loads the
 *      repo-root .env, which may set DAYSIDE_BASE_PATH; set it empty in the
 *      shell so that file cannot fill it:
 *        DAYSIDE_BASE_PATH= DAYSIDE_DATA_PATH=/path/to/shadow/data node __backend/index.js
 *      Its boot line reads "dataRoot: shadow".
 *   5. Run the suite against it (Chromium: the kill-mid-edit test crashes the
 *      renderer through CDP):
 *        BASE_URL=http://localhost:<port> AGENDA_TEST_TOKEN=<host token> \
 *        AGENDA_TEST_HOUSEHOLD=<household id> AGENDA_TEST_TIMEZONE=<household timezone> \
 *        npx playwright test --config tests/_infrastructure/config/playwright.config.mjs tests/live/flow/agenda
 *      The participant tests also need AGENDA_TEST_CHARADES_DEFINITION, and the
 *      ordinary-content test AGENDA_TEST_ORDINARY_DISPLAY and AGENDA_TEST_ORDINARY_QUEUE,
 *      all naming content in the shadow tree.
 *   6. Stop that backend, then start the dev server again if you need it.
 */
import {test as base,expect} from '@playwright/test';
import {writeFile} from 'node:fs/promises';
import {createAgendaFixture} from './fixture.mjs';

// Playwright grants fixture teardown a separate lifetime even after a test timeout.
export const test=base.extend({agendaFixture:async({page,request},use,testInfo)=>{
 const events=[];
 page.on('console',message=>{
  const match=message.text().match(/\b(menu\.tap-select|menu\.navigation\.error|agenda-menu\.(?:request|error)|agenda\.editor\.\w+|participant-launch\.(?:request|response|operation|result|error|cancel))\b/);
  if (match) events.push({event:match[1]});
 });
 page.on('pageerror',error=>events.push({event:'pageerror',name:error.name}));
 page.on('response',response=>{const path=new URL(response.url()).pathname;if (/\/participant-launches\/(inspect|begin|resume)$/.test(path)) events.push({event:'launch-http',operation:path.split('/').pop(),status:response.status()});});
 const fixture=await createAgendaFixture({page,request},testInfo);
 try {await use(fixture);} finally {
  testInfo.setTimeout(testInfo.timeout+30000);
  try {await writeFile(testInfo.outputPath('agenda-events-private.json'),JSON.stringify(events,null,2));} finally {await fixture.cleanup();}
 }
}});
export {expect};
