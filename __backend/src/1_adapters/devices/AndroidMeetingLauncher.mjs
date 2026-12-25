import { parseZoomUrl } from '../../../../__capabilities/device-dispatch/shared/zoomInvite.mjs';

export class AndroidMeetingLauncher {
  constructor({ clientFor }) { this.clientFor = clientFor; }

  async openZoom(deviceId, url) {
    if (!parseZoomUrl(url)) return { status: 'invalid' };
    try {
      const client = await this.clientFor(deviceId, { logDeviceText: false });
      if (!client) return { status: 'unavailable' };
      const intent = 'intent://' + url.slice(8) +
        '#Intent;scheme=https;action=android.intent.action.VIEW;package=us.zoom.videomeetings;end';
      const result = await client.post('/launch', { intent }, { timeout: 25_000 });
      if (result.ok && result.data?.launched === true) {
        return { status: 'launched', observedInFront: result.data.observedInFront === true || null };
      }
      if (['not_installed','not_allowed'].includes(result.deviceCode)) return { status: result.deviceCode };
      if (result.deviceCode === 'launch_not_observed') return { status: 'unconfirmed', reason: 'not_observed' };
      if (['TIMEOUT','DEVICE_TIMEOUT'].includes(result.code)) return { status: 'unconfirmed', reason: 'timeout' };
      if (result.code === 'COMMAND_REJECTED') {
        return { status: 'refused' };
      }
    } catch { /* Delivery is uncertain. Never expose raw exceptions. */ }
    return { status: 'unconfirmed' };
  }
}
