import {test,expect} from './agendaTest.mjs';
import {currentListId,currentListRoute} from './fixture.mjs';
import {assertPresentationSchedule} from './presentationSchedule.mjs';
import {writeFile} from 'node:fs/promises';
import {defaultParticipantSettings} from '../../../../__app_modules/games/party-games/portable/participantSettings.mjs';

test.use({actionTimeout:10000});

test('launches a participant-bound Charades session and returns to the current meeting menu',async({page,request,agendaFixture:fixture},testInfo)=>{
 const definition=process.env.AGENDA_TEST_CHARADES_DEFINITION;
 if (!definition) throw Error('AGENDA_TEST_CHARADES_DEFINITION must identify an installed Charades definition');
  // The series, its people and the Charades row are made through the API on the shadow tree.
  const guestName=`Live guest ${fixture.id.slice(5,13)}`;const guest=await fixture.createGuest(guestName);
  const participants=[{id:'rp-guest',person:guest},...['Guest 1','Guest 2','Guest 3'].map((name,index)=>({id:`rp-anon-${index+1}`,anonymous:true,display:{name,avatar:null}}))];
  const chosen=['rp-guest','rp-anon-1','rp-anon-2'];
  const settings={...defaultParticipantSettings(),autostart:false,charades:{default_clue_mode:'text',clue_modes:{'rp-guest':'reader','rp-anon-1':'image','rp-anon-2':'text'}}};
  const setup={schema:'agenda-activity-setup/v1',action:'open',participants:{mode:'explicit',ids:chosen},consumer:{id:'party-games',version:1},settings};
  await fixture.createSeries({participants,rows:[
   {id:'charades',title:'Acceptance Charades',label:'Acceptance Charades',item:{open:`party-games/${definition}`},setup},
   {id:'filler',title:'Filler',label:'Filler',item:{input:'app:gratitude',action:'Open'},rule:{kind:'repeat'}},
  ]});
  const program=(await fixture.table()).program;const item={uid:'charades'};
  expect(program.people).toHaveLength(4);const excluded=program.people.find(person=>person.name==='Guest 3');expect(excluded?.anonymous).toBe(true);expect(program.rows.charades.setup.participants.ids).toHaveLength(3);expect(program.rows.charades.setup.participants.ids).not.toContain(excluded.id);
  const menuPath=currentListRoute(fixture);
  const readMenu=async version=>{const result=await request.get(menuPath,{headers:{...fixture.headers,...(version ? {'X-Dayside-Participant-Launch-Version':version}:{})}});expect(result.ok()).toBe(true);expect(result.headers()['cache-control']).toBe('private, no-store');expect(result.headers().vary).toMatch(/X-Dayside-Participant-Launch-Version/i);expect(result.headers().vary).toMatch(/Authorization/i);expect(result.headers().vary).toMatch(/Cookie/i);return result.json();};
  const supported=await readMenu('1');await writeFile(testInfo.outputPath('agenda-menu-http-private.json'),JSON.stringify(supported,null,2));const aware=supported.items.find(row=>row.uid===item.uid);expect(aware.participantLaunches.open.schema).toBe('participant-launch-ref/v1');
  for(const version of ['', '01']) {const legacy=await readMenu(version);const disabled=legacy.items.find(row=>row.uid===item.uid);expect(disabled.disabled).toBe(true);expect(disabled.open).toBeUndefined();expect(disabled.participantLaunches).toBeUndefined();expect(legacy.notice).toMatch(/update/i);}

  let admissions=0;page.on('request',req=>{if(req.method()==='POST' && /participant-launches\/begin$/.test(new URL(req.url()).pathname)) admissions++;});
  const callerName=await fixture.createCallerMenu(currentListId(fixture));
  await page.goto(`/tv?list=${encodeURIComponent(`menu:${callerName}`)}`);await page.getByText('Open week',{exact:true}).click();await expect(page.getByText('Acceptance Charades',{exact:true})).toBeVisible();await page.screenshot({path:testInfo.outputPath('tv-dated-menu.png')});
  await page.getByText('Acceptance Charades',{exact:true}).click();await expect(page.getByText('Review activity')).toBeVisible();expect(admissions).toBe(0);
  const preview=page.getByRole('list',{name:'Participants and clue modes'});
  for(const [name,mode] of [[guestName,'Reader'],['Guest 1','Image'],['Guest 2','Text']]) {const row=preview.getByRole('listitem').filter({hasText:name});await expect(row.getByText(name,{exact:true})).toBeVisible();await expect(row.getByText(`Clue: ${mode}`,{exact:true})).toBeVisible();}
  // A compact viewport forces genuine overflow and exercises the dialog's one input owner.
  const normalViewport=page.viewportSize();await page.setViewportSize({width:normalViewport.width,height:160});
  await expect.poll(()=>preview.evaluate(el=>el.scrollHeight>el.clientHeight)).toBe(true);await preview.focus();
  for(let i=0;i<10;i++){if(await preview.evaluate(el=>el.scrollTop+el.clientHeight>=el.scrollHeight-1))break;await page.keyboard.press('ArrowDown');}
  expect(await preview.evaluate(el=>el.scrollTop+el.clientHeight>=el.scrollHeight-1)).toBe(true);const lastRow=preview.getByRole('listitem').last();const listBounds=await preview.boundingBox(),lastBounds=await lastRow.boundingBox(),panelBounds=await page.locator('.tv-action-dialog__panel').boundingBox();expect(lastBounds.y).toBeGreaterThanOrEqual(Math.max(listBounds.y,panelBounds.y,0)-1);expect(lastBounds.y+lastBounds.height).toBeLessThanOrEqual(Math.min(listBounds.y+listBounds.height,panelBounds.y+panelBounds.height,160)+1);
  await page.keyboard.press('ArrowDown');await expect(page.getByRole('button',{name:'Start',exact:true})).toBeFocused();await page.setViewportSize(normalViewport);
  await expect(preview.getByText('Guest 3',{exact:true})).toHaveCount(0);await expect(page.getByRole('dialog',{name:'Activity launch'}).locator('pre')).toHaveCount(0);await expect(page.getByRole('button',{name:'Start',exact:true})).toBeVisible();await page.screenshot({path:testInfo.outputPath('tv-confirmation.png')});
  // A separate authenticated edit invalidates the inspected revision before admission.
  await fixture.commands([{type:'update-row',row:'filler',changes:{label:'Filler revised'}}]);
  const staleResponse=page.waitForResponse(response=>response.request().method()==='POST' && /participant-launches\/begin$/.test(new URL(response.url()).pathname));
  await page.getByRole('button',{name:'Start',exact:true}).focus();await page.keyboard.press('Enter');expect((await staleResponse).status()).toBe(409);await expect(page.getByRole('button',{name:'Refresh',exact:true})).toBeVisible();
  const refreshedOptions=page.waitForResponse(response=>response.request().method()==='POST' && /participant-launches\/inspect$/.test(new URL(response.url()).pathname));
  await page.getByRole('button',{name:'Refresh',exact:true}).click();const options=await refreshedOptions;expect(options.ok()).toBe(true);expect((await options.json()).choices).toEqual([]);await expect(page.getByText('Review activity')).toBeVisible();expect(admissions).toBe(1);
  const responsePromise=page.waitForResponse(response=>response.request().method()==='POST' && /participant-launches\/begin$/.test(new URL(response.url()).pathname));
  await page.getByRole('button',{name:'Start',exact:true}).focus();await page.keyboard.press('Enter');const response=await responsePromise;expect(response.ok()).toBe(true);const launch=await response.json();if(launch.kind==='ready'){fixture.manifest.sessionIds.push(launch.output.data.session_id);await fixture.saveManifest();}expect(launch.kind).toBe('ready');expect(admissions).toBe(2);
  const repeated=await request.post('/api/v1/participant-launches/begin',{headers:fixture.headers,data:response.request().postDataJSON()});expect(repeated.ok()).toBe(true);expect((await repeated.json()).launch_id).toBe(launch.launch_id);
  expect(launch.participant_context.participants).toHaveLength(3);expect(launch.participant_context.participants.map(person=>person.display.name)).toEqual([guestName,'Guest 1','Guest 2']);expect(launch.participant_context.participants.some(person=>person.display.name==='Guest 3')).toBe(false);expect(new Set(launch.participant_context.participants.map(p=>p.participant_id)).size).toBe(3);
  // The household's choosing wheel, one segment per seat.
  await expect(page.locator('.wheel-wrapper')).toBeVisible();expect(await page.locator('.wheel-wrapper .segment-avatar, .wheel-wrapper .segment-initials').count()).toBe(3);
  await page.screenshot({path:testInfo.outputPath('charades-session.png')});
  const sessionResponse=await request.get(`/api/v1/gaming/sessions/${encodeURIComponent(launch.output.data.session_id)}`,{headers:fixture.headers});expect(sessionResponse.ok()).toBe(true);const session=await sessionResponse.json();
  expect(session.header.seats).toHaveLength(3);expect(session.header.seats.map(seat=>seat.name)).toEqual([guestName,'Guest 1','Guest 2']);expect(session.header.seats.some(seat=>seat.name==='Guest 3')).toBe(false);expect(new Set(session.header.seats.map(seat=>seat.id)).size).toBe(3);
  const modeByName=new Map([[guestName,'reader'],['Guest 1','image'],['Guest 2','text']]);const modeById=new Map(session.header.seats.map(seat=>[seat.id,modeByName.get(seat.name)]));
  expect(session.header.seats.map(seat=>seat.members[0].avatar)).toEqual(launch.participant_context.participants.map(person=>person.display.avatar));
  assertPresentationSchedule(session,modeById);
  // Exercise the real wheel's automatic handoff and this fixture's own clue/turn controls.
  await expect(page.getByRole('button',{name:'Go',exact:true})).toBeVisible({timeout:20000});
  const clueRead=await request.get(`/api/v1/gaming/sessions/${encodeURIComponent(launch.output.data.session_id)}`,{headers:fixture.headers});expect(clueRead.ok()).toBe(true);const clueSession=await clueRead.json();expect(clueSession.state.phase).toBe('challenge-ready');expect(clueSession.state.clue_presentation).toBe(modeById.get(clueSession.state.performer_id));
  if(clueSession.state.clue_presentation==='image') {await expect(page.getByTestId('image-decoder-subject')).toBeVisible();await expect(page.locator('.image-decoder-display')).toHaveAttribute('data-status','ready');} else await expect(page.getByRole('img',{name:'Encoded charades clue for the performer'})).toBeVisible();
  await page.screenshot({path:testInfo.outputPath('charades-clue-private.png')});
  // The original caller stays beneath the dated source frame through the actual session.
  await page.keyboard.press('Escape');await page.getByRole('button',{name:'Leave game'}).click();const sourceReturn=page.getByText('Acceptance Charades',{exact:true});await expect(sourceReturn).toBeVisible();await expect(sourceReturn.locator('..')).toHaveClass(/active/);await page.screenshot({path:testInfo.outputPath('tv-nested-return-focus.png')});
  await page.keyboard.press('Escape');await expect(page.getByText('Open week',{exact:true})).toBeVisible();await page.getByText('Open week',{exact:true}).click();await page.getByText('Acceptance Charades',{exact:true}).click();
  const callerResume=page.waitForResponse(r=>r.request().method()==='POST' && /participant-launches\/resume$/.test(new URL(r.url()).pathname));await page.getByRole('button',{name:/^(Resume|View)/}).first().click();const callerResumed=await callerResume;expect(callerResumed.ok()).toBe(true);expect((await callerResumed.json()).output.data.session_id).toBe(launch.output.data.session_id);await expect(page.locator('.charades')).toBeVisible();
  await page.reload();await expect(page.locator('.charades')).toBeVisible();const originalSessionUrl=page.url();const originalUrl=new URL(originalSessionUrl);expect(originalUrl.searchParams.get('session')).toBe(launch.output.data.session_id);expect(originalUrl.searchParams.has('participants')).toBe(false);
  await page.keyboard.press('Escape');await page.getByRole('button',{name:'Leave game'}).click();await expect(page.getByText('Acceptance Charades',{exact:true})).toBeVisible();
  await page.getByText('Acceptance Charades',{exact:true}).click();await expect(page.getByRole('button',{name:/^(Resume|View)/}).first()).toBeVisible();
  const resumePromise=page.waitForResponse(r=>r.request().method()==='POST' && /participant-launches\/resume$/.test(new URL(r.url()).pathname));await page.getByRole('button',{name:/^(Resume|View)/}).first().click();const resumed=await resumePromise;expect(resumed.ok()).toBe(true);expect((await resumed.json()).output.data.session_id).toBe(launch.output.data.session_id);await expect(page.locator('.charades')).toBeVisible();
  await page.keyboard.press('Escape');await page.getByRole('button',{name:'Leave game'}).click();const returned=page.getByText('Acceptance Charades',{exact:true});await expect(returned).toBeVisible();await expect(returned.locator('..')).toHaveClass(/active/);await page.screenshot({path:testInfo.outputPath('tv-return-focus.png')});
  // A newer preferred launch must not replace an explicit saved session.
  await returned.click();await expect(page.getByRole('button',{name:/^(Resume|View)/}).first()).toBeVisible();
  const newerPromise=page.waitForResponse(r=>r.request().method()==='POST' && /participant-launches\/begin$/.test(new URL(r.url()).pathname));await page.getByRole('button',{name:'New',exact:true}).click();const newerResponse=await newerPromise;expect(newerResponse.ok()).toBe(true);const newer=await newerResponse.json();expect(newer.kind).toBe('ready');expect(newer.output.data.session_id).not.toBe(launch.output.data.session_id);fixture.manifest.sessionIds.push(newer.output.data.session_id);await fixture.saveManifest();
  await expect(page.locator('.charades')).toBeVisible();await page.goto(originalSessionUrl);await expect(page.locator('.charades')).toBeVisible();expect(new URL(page.url()).searchParams.get('session')).toBe(launch.output.data.session_id);
  // Archiving the series keeps the saved game; the screen's way back says the series is archived.
  {
   const before=await request.get(fixture.seriesPath,{headers:fixture.headers});expect(before.ok()).toBe(true);
   const archived=await request.post(`${fixture.seriesPath}/archive`,{headers:{...fixture.headers,'If-Match':before.headers().etag},data:{}});expect(archived.ok()).toBe(true);
   const attached=page.waitForResponse(r=>r.request().method()==='GET' && new URL(r.url()).pathname.endsWith(`/gaming/sessions/${encodeURIComponent(launch.output.data.session_id)}`));
   await page.reload();const savedResponse=await attached;expect(savedResponse.ok()).toBe(true);expect((await savedResponse.json()).header.session_id).toBe(launch.output.data.session_id);await expect(page.locator('.charades')).toBeVisible();
  }
  await page.keyboard.press('Escape');await page.getByRole('button',{name:'Leave game'}).click();await expect(page.getByText('This series is archived.')).toBeVisible();

});
