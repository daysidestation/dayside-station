import { expect, it, vi } from 'vitest';
import { AndroidMeetingLauncher } from './AndroidMeetingLauncher.mjs';

it('opens one package-bound VIEW intent and preserves encoded query bytes', async () => {
  const post = vi.fn().mockResolvedValue({ok:true,data:{launched:true,observedInFront:null}});
  const launcher = new AndroidMeetingLauncher({clientFor: () => ({post})});
  expect(await launcher.openZoom('room','https://zoom.us/w/123456789?pwd=a%2Bb')).toEqual({status:'launched',observedInFront:null});
  expect(post).toHaveBeenCalledWith('/launch',{intent:'intent://zoom.us/w/123456789?pwd=a%2Bb#Intent;scheme=https;action=android.intent.action.VIEW;package=us.zoom.videomeetings;end'},{timeout:25_000});
});

it.each([
  [{ok:false, deviceCode:'launch_not_observed'}, {status:'unconfirmed',reason:'not_observed'}],
  [{ok:false, code:'TIMEOUT'}, {status:'unconfirmed',reason:'timeout'}],
  [{ok:true, data:{}}, {status:'unconfirmed'}],
  [{ok:false, deviceCode:'not_allowed'}, {status:'not_allowed'}],
  [{ok:false, deviceCode:'not_installed'}, {status:'not_installed'}],
  [{ok:false, code:'COMMAND_REJECTED'}, {status:'refused'}],
])('returns a bounded device receipt', async (reply, expected) => {
  const launcher = new AndroidMeetingLauncher({clientFor: () => ({post:async () => reply})});
  expect(await launcher.openZoom('room','https://zoom.us/w/123456789')).toEqual(expected);
});
