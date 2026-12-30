// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import { phonePage, phoneSignInState, _resetPhoneSignInForTests } from '../../lib/phoneSignIn.js';
import { createParticipantLaunchClient } from './participantLaunchClient.js';

it('posts only the launch request using the established authenticated headers', async () => {
  localStorage.setItem('ds_token','test-token');
  const fetcher=vi.fn().mockResolvedValue({ok:true,json:async()=>({ready:true})});
  const client=createParticipantLaunchClient(fetcher);
  await client.inspect({ref:{schema:'participant-launch-ref/v1',provider:'agenda',ref:'opaque'},action:'display'});
  expect(fetcher).toHaveBeenCalledWith('/api/v1/participant-launches/inspect',expect.objectContaining({method:'POST',headers:expect.objectContaining({Authorization:'Bearer test-token','Content-Type':'application/json'})}));
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ref:{schema:'participant-launch-ref/v1',provider:'agenda',ref:'opaque'},action:'display'});
  localStorage.removeItem('ds_token');
});

it('reports a completed launch by its id', async () => {
  const fetcher=vi.fn().mockResolvedValue({ok:true,json:async()=>({accepted:true})});
  const client=createParticipantLaunchClient(fetcher);
  await expect(client.complete('pl_1',{winner:'team-1'})).resolves.toEqual({accepted:true});
  expect(fetcher.mock.calls[0][0]).toBe('/api/v1/participant-launches/complete');
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({launch_id:'pl_1',result:{winner:'team-1'}});
});

it('posts each launch operation to the same path as before', async () => {
  const fetcher=vi.fn().mockResolvedValue({ok:true,json:async()=>({kind:'ready'})});
  const client=createParticipantLaunchClient(fetcher);
  await client.inspect({}); await client.begin({}); await client.resume({}); await client.complete('pl_1',{});
  expect(fetcher.mock.calls.map(([url])=>url)).toEqual(['/api/v1/participant-launches/inspect','/api/v1/participant-launches/begin','/api/v1/participant-launches/resume','/api/v1/participant-launches/complete']);
});

it('starts the page over when somebody else is signed in on this phone by now', async () => {
  window.dayside = { deviceId: 'phone' };
  phonePage();
  try {
    const client=createParticipantLaunchClient(async () => Response.json({ code: 'other_person', error: 'x' }, { status: 409 }));
    await expect(client.begin({})).rejects.toMatchObject({ status: 409 });
    expect(phoneSignInState().over).toBe(true);
  } finally { _resetPhoneSignInForTests(); delete window.dayside; }
});
