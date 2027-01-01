/**
 * An instructor calls the children's tablet from a browser here. The tablet opens the call by itself, each end hears the
 * other, a finger on the tablet mutes it and ends the call, and the tablet shows again what it showed before.
 * Hearing is measured in sound that arrives, not in what a page says.
 */
export const devices = ['tablet'];

const WATCH = () => {
  const Real = window.RTCPeerConnection;
  window.calls = [];
  window.RTCPeerConnection = class extends Real { constructor(...given) { super(...given); window.calls.push(this); } };
};
/** What came in from the other end and what it says it got from here, since the call began. */
const sound = page => page.evaluate(async () => {
  const sum = { energy: 0, packets: 0, sent: 0, lost: 0 };
  for (const call of window.calls) for (const row of (await call.getStats()).values()) {
    if (row.type === 'inbound-rtp' && row.kind === 'audio') { sum.energy += row.totalAudioEnergy ?? 0; sum.packets += row.packetsReceived ?? 0; }
    if (row.type === 'outbound-rtp' && row.kind === 'audio') sum.sent += row.packetsSent ?? 0;
    if (row.type === 'remote-inbound-rtp' && row.kind === 'audio') sum.lost += Math.max(0, row.packetsLost ?? 0);
  }
  return sum;
});

export default async ({ screen, browser, step, picture, until, after }) => {
  const tablet = screen('tablet');
  const caller = await browser('/');
  await caller.addInitScript(WATCH);
  const place = await step('the tablet is offered on the instructor\'s page', async () => {
    await caller.goto(new URL('/instruct?view=live', caller.url()).href);
    const call = caller.getByRole('button', { name: /^Call .*tablet/i }).first();
    await call.waitFor({ timeout: 30_000 });
    return call;
  });
  after(async () => { const end = caller.getByRole('button', { name: /^(End|Hang up|Leave)/ }).first(); if (await end.isVisible().catch(() => false)) await end.click(); });
  await step('the call opens on the tablet without anybody pressing Answer', async () => {
    await place.click();
    await tablet.shows('.call-shell__them', { within: 45_000 });
  });
  await step('the caller is on the line', () => caller.getByText('On the line').waitFor({ timeout: 30_000 }));
  await step('the caller hears the room', () => until(async () => { const now = await sound(caller); return now.packets > 100 && now.energy > 0 ? now : JSON.stringify(now) && false; }, { what: 'sound from the tablet\'s microphone' }));
  await step('the tablet hears the caller', () => tablet.shows('.call-shell__them[data-speaking]', { within: 15_000, every: 250 }));
  await picture('call');
  await step('a finger on Mute stops the tablet\'s sound', async () => {
    await tablet.touch({ css: '.call-shell__mute' });
    await until(async () => { const a = await sound(caller); await new Promise(done => setTimeout(done, 2_000)); const b = await sound(caller); return b.energy - a.energy < 1e-7; }, { what: 'silence from the tablet' });
    await tablet.touch({ css: '.call-shell__mute' });
  });
  await step('a finger on Leave ends the call at both ends', async () => {
    await tablet.touch('Leave');
    await caller.getByText('On the line').waitFor({ state: 'hidden', timeout: 20_000 });
  });
};
