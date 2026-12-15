// @vitest-environment daylight-dom
import { expect, it, vi } from 'vitest';
import { createAgendaClient } from './agendaClient.js';
it('uses a conditional write and returns the new document and ETag',async()=>{
 const fetcher=vi.fn(async()=>new Response(JSON.stringify({series_id:'s',revision:2}),{status:200,headers:{'Content-Type':'application/json',ETag:'"two"'}}));
 const client=createAgendaClient(fetcher);
 expect(await client.setSeriesImage('s','/media/img/lists/a.jpg','"one"')).toEqual({document:{series_id:'s',revision:2},etag:'"two"'});
 expect(fetcher.mock.calls[0][0]).toBe('/api/v1/admin/content/agendas/s/image');
 expect(fetcher.mock.calls[0][1]).toMatchObject({method:'PUT',headers:{'Content-Type':'application/json','If-Match':'"one"'},body:JSON.stringify({image:'/media/img/lists/a.jpg'})});
});
it('retains field errors and status on conflicts',async()=>{
 const client=createAgendaClient(async()=>new Response(JSON.stringify({code:'revision_conflict',errors:[{field:'plan',message:'changed'}]}),{status:409}));
 await expect(client.plan('s','p')).rejects.toMatchObject({status:409,code:'revision_conflict',errors:[{field:'plan',message:'changed'}]});
});
it('uses the canonical agenda and guest administration mounts',async()=>{
 const fetcher=vi.fn(async()=>new Response('{}',{status:200}));const client=createAgendaClient(fetcher);
 await client.series('s');await client.people();await client.createGuest({id:'v',name:'Visitor'},'"0"');
 expect(fetcher.mock.calls.map(([url])=>url)).toEqual(['/api/v1/admin/content/agendas/s','/api/v1/admin/people?includeArchived=true','/api/v1/admin/people/guests']);
});
it('sends shared authentication, device, context and conditional headers from the default client',async()=>{
 const {agendaClient}=await import('./agendaClient.js');
 const {setRequestContextHeaders}=await import('../../../../../frontend/src/lib/requestContextHeaders.mjs');
 localStorage.setItem('ds_token','neutral-token');window.__DAYLIGHT_DEVICE_ID='sample-screen';setRequestContextHeaders('agenda-test',{'X-Sample-Context':'sample'});
 const fetcher=vi.fn(async()=>new Response('{}',{status:200,headers:{ETag:'"next"'}}));vi.stubGlobal('fetch',fetcher);
 try {await agendaClient.setSeriesImage('s',null,'"old"');expect(fetcher.mock.calls[0][1].headers).toMatchObject({Authorization:'Bearer neutral-token','X-Daylight-Device':'fleet:sample-screen','X-Sample-Context':'sample','If-Match':'"old"'});}
 finally {localStorage.removeItem('ds_token');delete window.__DAYLIGHT_DEVICE_ID;setRequestContextHeaders('agenda-test',null);vi.unstubAllGlobals();}
});

it('reads the default same-origin series URL without a JSON content type and preserves its revision', async () => {
  const fetcher = vi.fn(async () => Response.json({ series: [] }, { headers: { ETag: '"series-rev"' } }));
  vi.stubGlobal('fetch', fetcher);
  try {
    const client = createAgendaClient();
    await expect(client.series('family/series')).resolves.toEqual({ document: { series: [] }, etag: '"series-rev"' });
    const [url, options] = fetcher.mock.calls[0];
    expect(url).toBe(location.origin + '/api/v1/admin/content/agendas/family%2Fseries');
    expect(options.headers['Content-Type']).toBeUndefined();
    expect(options.headers['If-Match']).toBeUndefined();
    expect(options.headers['X-Daylight-Device']).toBeTruthy();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('forwards the agenda read signal without changing the response envelope', async () => {
  const { signal } = new AbortController();
  const fetcher = vi.fn(async () => Response.json({}, { headers: { ETag: '"revision"' } }));
  const client = createAgendaClient(fetcher);
  const responses = await Promise.all([
    client.seriesList({ signal }),
    client.plans('family/series', { signal }),
    client.plan('series-a', 'ap_week-one', { signal }),
    client.people({ signal }),
  ]);
  expect(responses).toEqual(Array(4).fill({ document: {}, etag: '"revision"' }));
  expect(fetcher.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
    ['/api/v1/admin/content/agendas', 'GET'],
    ['/api/v1/admin/content/agendas/family%2Fseries/plans', 'GET'],
    ['/api/v1/admin/content/agendas/series-a/plans/ap_week-one', 'GET'],
    ['/api/v1/admin/people?includeArchived=true', 'GET'],
  ]);
  for (const [, options] of fetcher.mock.calls) expect(options.signal).toBe(signal);
  await expect(client.plan('family/series', 'week/one', { signal })).rejects.toMatchObject({ code: 'invalid_content_id' });
  expect(fetcher).toHaveBeenCalledTimes(4);
});

it('reaches the program routes, with keepalive and the undo op id in the body', async () => {
  const fetcher = vi.fn(async () => Response.json({ revision: 1 }));
  const client = createAgendaClient(fetcher);
  await client.table('series-a', { from: '2026-01-04', count: 9 });
  await client.commands('series-a', [{ op_id: 'op-1', type: 'set-cell' }], { keepalive: true });
  await client.undo('series-a', 'op-1', 'op-2');
  await client.journal('series-a', { date: '2026-01-11' });
  await client.checkRule('series-a', 'src:item/1');
  expect(fetcher.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
    ['/api/v1/admin/content/agendas/series-a/table?from=2026-01-04&count=9', 'GET'],
    ['/api/v1/admin/content/agendas/series-a/commands', 'POST'],
    ['/api/v1/admin/content/agendas/series-a/commands/op-1/undo', 'POST'],
    ['/api/v1/admin/content/agendas/series-a/journal?date=2026-01-11', 'GET'],
    ['/api/v1/admin/content/agendas/series-a/rules/check', 'POST'],
  ]);
  expect(fetcher.mock.calls[1][1].keepalive).toBe(true);
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({ op_id: 'op-2' });
});

it('creates a series with a POST to the agendas', async () => {
  const fetcher = vi.fn(async () => Response.json({ series_id: 'game-night' }, { status: 201 }));
  const client = createAgendaClient(fetcher);
  const { document } = await client.createSeries({ title: 'Game Night', meeting_day: 'friday' });
  expect(document.series_id).toBe('game-night');
  const [url, options] = fetcher.mock.calls[0];
  expect([url, options.method]).toEqual(['/api/v1/admin/content/agendas', 'POST']);
  expect(JSON.parse(options.body)).toEqual({ title: 'Game Night', meeting_day: 'friday' });
});

it('sends a date\'s own changes as one op of series commands, and undoes it with an empty body', async () => {
  const fetcher = vi.fn(async () => Response.json({ op_id: 'op-9', replayed: false, results: [{}] }));
  const client = createAgendaClient(fetcher);
  const commands = [{ aggregate: 'series-a/2026-01-11', type: 'hide', itemId: 'story', hidden: true }];
  await client.dateCommands('series-a', { op_id: 'op-9', commands });
  await client.undoDateChange('series-a', 'op-9');
  expect(fetcher.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
    ['/api/v1/admin/content/agendas/series-a/commands', 'POST'],
    ['/api/v1/admin/content/agendas/series-a/commands/op-9/undo', 'POST'],
  ]);
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ op_id: 'op-9', commands });
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({});
});
