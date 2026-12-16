// Planning over time in the program planner (the Lists table with date
// columns), against a shadow data tree: see agendaTest.mjs for how to run.
import {test,expect} from './agendaTest.mjs';
// Screens (menu titles, notices) use the portable label, "Mon Dec 14".
import {formatMeetingLabel,currentListId} from './fixture.mjs';
// The planner's column headings use its own, in the browser's locale, "Mon, Dec 14".
import {formatMeetingLabel as plannerLabel} from '../../../../__app_modules/household/agenda/browser/admin/tableModel.js';

// The browser formats in the same locale as this process, so plannerLabel here matches the page.
const LOCALE=Intl.DateTimeFormat().resolvedOptions().locale;
const VIEWPORT={width:2560,height:1300};
test.use({actionTimeout:10000,viewport:VIEWPORT,locale:LOCALE});

// App inputs the screen registry knows, so they need no content in the shadow
// tree. None of them changes anything in the house when opened.
const INPUTS=['app:gratitude','app:weekly-review','app:keycode','app:glympse','app:family-selector','app:school'];
const SONG={id:'song',title:'Song',label:'Song',item:{action:'Open'},rule:{kind:'pick',when_empty:'off'}};
const OPENING={id:'opening',title:'Opening',label:'Opening',item:{input:'app:gratitude',action:'Open'},rule:{kind:'repeat'}};

const plannerPath=(fixture,date)=>`/admin/content/agendas/${fixture.id}${date ? `?date=${date}` : ''}`;
/** A date cell at rest: "Change <row> on <date>" (DateCells' CellCard). */
const cellCard=(page,row,date)=>page.getByRole('button',{name:`Change ${row} on ${plannerLabel(date)}`,exact:true});
const saveState=page=>page.getByTestId('queue-state');
const outboxKey=fixture=>`agenda.outbox.${fixture.id}`;
const queued=(page,fixture)=>page.evaluate(key=>JSON.parse(localStorage.getItem(key) || '[]').length,outboxKey(fixture));

/** Open a cell from the keyboard, type a content id and press Enter: no click. */
async function fillCell(page,row,date,input) {
 await cellCard(page,row,date).focus();
 await page.keyboard.press('Enter');
 const search=page.getByLabel('Search content...');
 await expect(search).toBeFocused();
 await search.fill(input);
 await search.press('Enter');
 await expect(search).toHaveCount(0);
}

/** The input a row shows on a date, as the server resolves it; undefined when absent. */
async function inputOn(fixture,rowId,date,query) {
 const document=await fixture.table(query);
 return document.columns.find(column=>column.date===date)?.rows.find(entry=>entry.rowId===rowId)?.item?.input;
}

async function openPlanner(page,fixture,date) {
 await page.goto(plannerPath(fixture,date));
 await expect(page.getByTestId('column-heading').first()).toBeVisible();
}

test('six cells filled by keyboard are kept after a reload',async({page,agendaFixture:fixture})=>{
 const {dates}=await fixture.createSeries({rows:[SONG]});
 const six=dates.slice(0,6);
 expect(six).toHaveLength(6);
 await openPlanner(page,fixture);
 for (const [index,date] of six.entries()) await fillCell(page,'Song',date,INPUTS[index]);
 await expect(saveState(page)).toHaveText(/^Saved/);
 await expect.poll(()=>queued(page,fixture)).toBe(0);
 await page.reload();
 await expect(page.getByTestId('column-heading').first()).toBeVisible();
 for (const [index,date] of six.entries()) {
  await expect(cellCard(page,'Song',date)).not.toContainText('Choose…');
  expect(await inputOn(fixture,'song',date)).toBe(INPUTS[index]);
 }
 // The date after the six was never chosen: "Leave it off" keeps it empty.
 await expect(cellCard(page,'Song',dates[6])).toContainText('Choose…');
});

test('a page killed mid-edit replays its outbox when reopened',async({page,agendaFixture:fixture})=>{
 const {current}=await fixture.createSeries({rows:[SONG]});
 await openPlanner(page,fixture);
 // Hold the ordinary sends so the edit stays in the stored queue.
 await page.route(`**${fixture.seriesPath}/commands`,route=>route.abort());
 await fillCell(page,'Song',current,INPUTS[2]);
 await expect.poll(()=>queued(page,fixture)).toBe(1);
 // The outbox's last chance is a keepalive fetch on pagehide or a hidden tab
 // (useProgramOutbox; no sendBeacon), and a keepalive request can outlive the
 // page's routes. Crash the renderer instead: no pagehide, no visibilitychange,
 // so only the stored queue can carry the edit. Chromium only.
 const cdp=await page.context().newCDPSession(page);
 await cdp.send('Page.crash').catch(()=>{});
 await page.close().catch(()=>{});
 expect(await inputOn(fixture,'song',current)).toBeUndefined();

 const reopened=await page.context().newPage();
 await fixture.signIn(reopened);
 await openPlanner(reopened,fixture);
 await expect(reopened.getByText(/^Restored 1 change from/)).toBeVisible();
 await expect.poll(()=>inputOn(fixture,'song',current)).toBe(INPUTS[2]);
 await expect.poll(()=>queued(reopened,fixture)).toBe(0);
 await expect(saveState(reopened)).toHaveText(/^Saved/);
 await reopened.close();
});

test('an edit from a second browser arrives in the first',async({page,browser,agendaFixture:fixture})=>{
 const {dates}=await fixture.createSeries({rows:[SONG]});
 const date=dates[1];
 await openPlanner(page,fixture);
 await expect(cellCard(page,'Song',date)).toContainText('Choose…');
 // A new context does not inherit the project's baseURL or locale.
 const other=await browser.newContext({baseURL:process.env.BASE_URL,viewport:VIEWPORT,locale:LOCALE});
 try {
  const otherPage=await other.newPage();
  await fixture.signIn(otherPage);
  await openPlanner(otherPage,fixture);
  await fillCell(otherPage,'Song',date,INPUTS[3]);
  await expect(saveState(otherPage)).toHaveText(/^Saved/);
  expect(await inputOn(fixture,'song',date)).toBe(INPUTS[3]);
  // The first planner re-reads the table every 30 seconds while visible.
  await expect(cellCard(page,'Song',date)).not.toContainText('Choose…',{timeout:45000});
 } finally {
  await other.close();
 }
});

test('the screen menu lists the current list and starts it',async({page,agendaFixture:fixture})=>{
 const {current}=await fixture.createSeries({rows:[OPENING,SONG]});
 await fixture.commands([{type:'set-cell',row:'song',date:current,value:{input:INPUTS[1]}}]);
 const {response,menu}=await fixture.readMenu('current');
 expect(response.headers()['cache-control']).toBe('private, no-store');
 expect(menu.title).toContain(formatMeetingLabel(current));
 expect(menu.items.map(item=>item.label)).toEqual(['Opening','Song']);
 const callerName=await fixture.createCallerMenu(currentListId(fixture));
 await page.goto(`/tv?list=${encodeURIComponent(`menu:${callerName}`)}`);
 await page.getByText('Open week',{exact:true}).click();
 const opening=page.getByText('Opening',{exact:true});
 await expect(opening).toBeVisible();
 await expect(page.getByText('Song',{exact:true})).toBeVisible();
 await opening.click();
 // The menu gives way to the item it started; Escape comes back to the list.
 await expect(opening).toBeHidden();
 await page.keyboard.press('Escape');
 await expect(page.getByText('Opening',{exact:true})).toBeVisible();
});

test('a row added mid-stream is on from its date and carries forward',async({page,agendaFixture:fixture})=>{
 const {dates}=await fixture.createSeries({rows:[OPENING]});
 const from=dates[2];
 await openPlanner(page,fixture,from);
 const before=await fixture.table();
 const add=page.getByRole('button',{name:`Add a row on ${plannerLabel(from)}`,exact:true});
 await add.focus();
 await page.keyboard.press('Enter');
 const search=page.locator('.item-row.empty-row').getByLabel('Search content...');
 await expect(search).toBeFocused();
 await search.fill(INPUTS[2]);
 await search.press('Enter');
 await expect(saveState(page)).toHaveText(/^Saved/);
 const after=await fixture.table();
 const added=Object.keys(after.program.rows).filter(rowId=>!before.program.rows[rowId]);
 expect(added).toHaveLength(1);
 const [rowId]=added;
 expect(after.program.rows[rowId].span).toEqual({from,until:null});
 for (const date of dates) {
  const shown=await inputOn(fixture,rowId,date);
  if (date<from) expect(shown,date).toBeUndefined();
  else expect(shown,date).toBe(INPUTS[2]);
 }
 // Further out than the planner's first read: the row is still there.
 const later=await fixture.table({from:dates[dates.length-1],count:'4'});
 for (const column of later.columns) expect(column.rows.some(entry=>entry.rowId===rowId),column.date).toBe(true);
});

test('a skipped date shows its notice on screens',async({page,agendaFixture:fixture})=>{
 const {current,dates}=await fixture.createSeries({rows:[OPENING]});
 const heading=plannerLabel(current);
 await openPlanner(page,fixture);
 await page.getByRole('button',{name:`More for ${heading}`,exact:true}).click();
 await page.getByRole('menuitem',{name:`No ${fixture.title} this week`}).click();
 await expect(page.getByRole('button',{name:`Restore ${heading}`,exact:true})).toBeVisible();
 const label=formatMeetingLabel(current);
 await expect(saveState(page)).toHaveText(/^Saved/);
 const notice=`No ${fixture.title} on ${label}. Next: ${formatMeetingLabel(dates[1])}.`;
 const {menu}=await fixture.readMenu('current');
 expect(menu.notice).toBe(notice);
 expect(menu.items.map(item=>item.label)).toEqual(['Opening']);
 await page.goto(`/tv?list=${encodeURIComponent(currentListId(fixture))}`);
 await expect(page.getByText(notice,{exact:true})).toBeVisible();
});
