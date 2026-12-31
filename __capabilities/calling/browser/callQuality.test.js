import { expect, it } from 'vitest';
import { createCallQuality } from './callQuality.js';

const stats = ({ packets, lost = 0, energy = 0, rtt = 0.02, sent = 0 }) => new Map([
  ['in', { type: 'inbound-rtp', kind: 'audio', packetsReceived: packets, packetsLost: lost, jitter: 0.004, totalAudioEnergy: energy }],
  ['src', { type: 'media-source', kind: 'audio', totalAudioEnergy: sent }],
  ['pair', { type: 'candidate-pair', nominated: true, currentRoundTripTime: rtt }]]);

it('says when a call turns bad and when it is well again, once each', () => {
  const quality = createCallQuality();
  expect(quality.sample(stats({ packets: 500 }))).toBeNull();
  expect(quality.sample(stats({ packets: 900, lost: 100 }))).toMatchObject({ state: 'loss', lossPct: 20 });
  expect(quality.sample(stats({ packets: 1300, lost: 200 }))).toBeNull();
  expect(quality.sample(stats({ packets: 1800, lost: 200, energy: 0.5 }))).toMatchObject({ state: 'good' });
  expect(quality.sample(stats({ packets: 1800, lost: 200, energy: 0.5 }))).toMatchObject({ state: 'nothing-received' });
  expect(quality.summary()).toMatchObject({ samples: 5, poor: 3, heard: true, spoken: false, worstLossPct: 20, worstRttMs: 20, worstJitterMs: 4 });
});

it('says how many pictures came in and went out, also after the connection was made again', () => {
  const quality = createCallQuality();
  const pictures = (framesDecoded, framesSent) => new Map([['v', { type: 'inbound-rtp', kind: 'video', framesDecoded }], ['o', { type: 'outbound-rtp', kind: 'video', framesSent }]]);
  expect(quality.summary()).toMatchObject({ picturesIn: 0, picturesOut: 0 });
  quality.sample(pictures(300, 280));
  quality.sample(pictures(20, 10));
  expect(quality.summary()).toMatchObject({ picturesIn: 300, picturesOut: 280 });
});
