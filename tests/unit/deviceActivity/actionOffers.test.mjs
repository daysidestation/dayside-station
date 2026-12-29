import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import fixtures from '../../../shared/contracts/device-activity/fixtures.json' with { type: 'json' };
import { readSnapshot } from '../../../shared/contracts/device-activity/registry.mjs';
import { offeredActions } from '../../../frontend/src/lib/deviceActivity/activityActions.js';
import { DeviceActivityService } from '../../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs';
import { SessionControlService } from '../../../__backend/src/3_applications/devices/services/SessionControlService.mjs';
import { DeviceSessionApiService } from '../../../__backend/src/3_applications/devices/services/DeviceSessionApiService.mjs';
import { createDeviceRouter } from '../../../__backend/src/4_api/v1/routers/device.mjs';

const everything = { transport: ['play', 'pause', 'stop', 'skipNext', 'skipPrev', 'seekAbs'], queue: [], config: [], input: [], load: [],
  reading: ['turn', 'goTo', 'zoom', 'close'] };
const controller = { policyRevision: 0, fullQueue: true, canView: () => true, canViewItem: () => true, canControl: () => true };
const target = (activityId, actions, extra) => ({ schema: 'controlTarget', version: 1, payload: { activityId, actions, ...extra } });

/** A song that plays, in session `s`, with what its page says may be done to it (nothing said without `actions`). */
function song({ id = 'song', sessionId = 's', actions } = {}) {
  const row = structuredClone(fixtures.activities['media.playback'].valid);
  return { ...row, id, contexts: actions ? [target(id, actions)] : [],
    payload: { ...row.payload, sessionId, state: 'playing', currentItem: { contentId: 'files:tune', format: 'audio', title: 'A small tune', duration: 60 } } };
}
const page = { id: 'doc', schema: 'reading.session', version: 1, label: 'Reading', primary: true, focused: true,
  payload: { workId: 'files:book', page: 1, title: 'A small book' } };

/** One screen that takes everything, its activities, and the real gate and router in front of a fake transport. */
function screen({ capabilities = everything } = {}) {
  let revision = 0, sessionId = 's';
  const activityService = new DeviceActivityService();
  const lease = activityService.open({ deviceId: 'den', connectionId: 'one', slot: 'browser', instanceId: 'page', generation: 1 });
  const sendCommand = vi.fn(async (_id, { commandId }) => ({ ok: true, commandId }));
  const sessionControl = new SessionControlService({
    transportGateway: { validateCommand: () => ({ valid: true, errors: [] }), sendCommand, buildCommand: command => command, waitForStateChange: vi.fn() },
    livenessService: { activityService, getLastSnapshot: () => ({ online: true, snapshot: { sessionId, state: 'playing' } }) },
    logger: { info: vi.fn(), warn: vi.fn() },
  });
  sessionControl.setHandlerLiveness({ isWarm: () => true, isFresh: () => true, capabilitiesOf: () => capabilities });
  const app = express().use(express.json()).use(createDeviceRouter({ activityService,
    sessionService: new DeviceSessionApiService({ activityService, sessionControl, logger: {} }) }));
  let sent = 0;
  return {
    activityService, lease, sendCommand,
    show(activities, session = 's') {
      sessionId = session;
      activityService.replace(lease, ++revision, { mode: 'full', observedAt: Date.now(), activities });
    },
    press: (action, extra = {}) => request(app).post('/den/session/transport').send({ commandId: `c${++sent}`, action, ...extra }),
    read: body => request(app).post('/den/reading').send({ commandId: `c${++sent}`, ...body }),
    offer(principal = controller) {
      const { activities } = readSnapshot(activityService.page('den', principal, 'detail'));
      return offeredActions(activities, sessionId);
    },
  };
}

describe('J17-E what a remote is offered', () => {
  it('offers no pause for an item that names only a word the station does not know', () => {
    const den = screen();
    den.show([song({ actions: ['karaoke'] })]);
    expect(den.offer().player).toEqual([]);
  });

  it('keeps the words it knows and leaves the others out', () => {
    const den = screen();
    den.show([song({ actions: ['karaoke', 'pause'] })]);
    expect(den.offer().player).toEqual(['pause']);
  });

  it('works out the usual actions only when the page says nothing', () => {
    const den = screen();
    den.show([song()]);
    expect(den.offer().player).toContain('pause');
    den.show([song({ actions: [] })]);
    expect(den.offer().player).toEqual([]);
  });

  it('tells a reader who may not control the screen nothing at all, which is not an empty offer', () => {
    const den = screen();
    den.show([song({ actions: ['karaoke'] })]);
    expect(den.offer({ ...controller, canControl: () => false }).player).toBeNull();
  });
});

describe('J17-E what the station sends on', () => {
  it('refuses a pause the item does not offer, though the screen takes pause', async () => {
    const den = screen();
    for (const actions of [['karaoke'], [], ['skipNext']]) {
      den.show([song({ actions })]);
      const { body } = await den.press('pause').expect(409);
      expect(body.code).toBe('CONTROL_UNAVAILABLE');
    }
    expect(den.sendCommand).not.toHaveBeenCalled();
    await den.press('skipNext').expect(200);
    await den.press('skipPrev').expect(409);
  });

  it('sends it on when the page said nothing, or nothing is known of the session', async () => {
    const den = screen();
    await den.press('pause').expect(200);
    den.show([song()]);
    await den.press('pause').expect(200);
    den.show([song({ sessionId: 'another', actions: [] })]);
    await den.press('pause').expect(200);
  });

  it('takes play and pause as one control: the offer may be a moment old', async () => {
    const den = screen();
    den.show([song({ actions: ['pause'] })]);
    await den.press('play').expect(200);
  });

  it('never holds back stop, seek or the pause that belongs to an offered move', async () => {
    const den = screen();
    den.show([song({ actions: ['move'] })]);
    await den.press('stop').expect(200);
    await den.press('seekAbs', { value: 3 }).expect(200);
    await den.press('pause', { moveId: 'm1', moveTo: 'loft' }).expect(200);
    await den.press('pause').expect(409);
  });

  it('goes by what is on now after a replacement, and a repeated command keeps its first answer', async () => {
    const den = screen();
    den.show([song({ actions: ['pause', 'skipNext'] })]);
    await den.press('skipNext', { commandId: 'again' }).expect(200);
    den.show([song({ id: 'locked', sessionId: 'next', actions: [] })], 'next');
    await den.press('skipNext').expect(409);
    await den.press('skipNext', { commandId: 'again' }).expect(200);
    expect(den.sendCommand).toHaveBeenCalledTimes(1);
  });

  it('forgets an offer when the page that made it is gone', async () => {
    const den = screen();
    den.show([song({ actions: [] })]);
    den.activityService.close(den.lease);
    await den.press('pause').expect(200);
  });

  it('ignores an offer made for another device', async () => {
    const den = screen();
    den.show([{ ...song(), contexts: [target('song', [], { deviceId: 'loft' })] }]);
    await den.press('pause').expect(200);
  });

  it('still refuses what the screen itself does not take', async () => {
    const den = screen({ capabilities: { ...everything, transport: ['play'] } });
    den.show([song({ actions: ['pause'] })]);
    expect((await den.press('pause').expect(422)).body.code).toBe('UNSUPPORTED');
  });

  it('asks an open document for its own words', async () => {
    const den = screen();
    den.show([{ ...page, contexts: [target('doc', ['turn'])] }]);
    await den.read({ action: 'turn', to: 'next' }).expect(200);
    expect((await den.read({ action: 'close' }).expect(409)).body.code).toBe('CONTROL_UNAVAILABLE');
    den.show([page]);
    await den.read({ action: 'close' }).expect(200);
  });
});
