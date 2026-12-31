/** The installed reading-session action measures a card scan with the household's display power check. */
import { describe, it, expect } from 'vitest';
import { ReadingSessionService } from '../../../__app_modules/learning/school/server/application/ReadingSessionService.mjs';
import { registerSchoolReadingAction } from '../../../__app_modules/learning/school/server/composition/reading-runtime.mjs';

class ImmediateScheduler { wait() { return Promise.resolve(); } }

describe('reading-session composition — scan measure', () => {
  it('a card painted on a display that is off logs one result and pushes once', async () => {
    const lines = [];
    const logger = { info: (event, data) => lines.push({ event, ...data }), warn: (event, data) => lines.push({ event, ...data }), error() {}, debug() {} };
    const pushes = [];
    const asked = [];
    let handler;
    const readingSessions = new ReadingSessionService({
      realtime: { readingRoomChanged() {} }, logger,
      scheduler: { withDeadline: (work) => work, every: () => () => {}, wait: async () => {} },
    });
    await registerSchoolReadingAction({
      readingSessions,
      deviceServices: { deviceService: { get: () => ({ notifyService: 'phone-a', name: 'Big Screen' }) } },
      homeAutomationAdapters: {},
      sendPush: async (push) => { pushes.push(push); },
      learnerDisplayName: async () => 'Learner A',
      screenContentTracker: { isPlaying: () => false },
      wakeScreenForBroadcast: async () => ({ ok: true }),
      schoolLifecycle: {}, eventBus: { broadcast() {} },
      rootLogger: { child: () => logger },
      learnerActions: { register: (_op, fn) => { handler = fn; } },
      nfcLocationsForReachability: () => ({}),
      displayPowerCheck: { isDisplayOn: async (id) => { asked.push(id); return { on: false, state: 'off', source: 'sensor' }; } },
      NodeAsyncScheduler: ImmediateScheduler,
    });
    await handler({ learnerId: 'learner-a', location: 'reader-a', target: 'screen-a' });
    readingSessions.acknowledge('reader-a', readingSessions.current('reader-a').pendingPresentation);
    await new Promise((resolve) => { setTimeout(resolve, 20); });

    expect(lines.filter((line) => line.event === 'school.reading.scan-result')).toEqual([expect.objectContaining({ outcome: 'dark' })]);
    expect(new Set(asked)).toEqual(new Set(['screen-a']));
    expect(pushes).toEqual([expect.objectContaining({ title: "📖 Learner A's story time can't be seen", message: 'The Big Screen is off' })]);
  });
});
