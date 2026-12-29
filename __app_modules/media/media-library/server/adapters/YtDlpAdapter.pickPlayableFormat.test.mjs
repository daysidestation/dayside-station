// @vitest-environment node
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { pickPlayableFormat } from "./YtDlpAdapter.mjs";

test('prefers top-level info.url when present', () => {
  const out = pickPlayableFormat({ url: 'https://cdn/merged.m3u8', protocol: 'm3u8_native', formats: [] });
  assert.deepEqual(out, { url: 'https://cdn/merged.m3u8', protocol: 'm3u8_native', kind: 'single' });
});

test('picks highest progressive/combined format', () => {
  const info = {
    formats: [
      { url: 'https://cdn/360.mp4', vcodec: 'avc1', acodec: 'mp4a', height: 360, protocol: 'https' },
      { url: 'https://cdn/720.mp4', vcodec: 'avc1', acodec: 'mp4a', height: 720, protocol: 'https' },
      { url: 'https://cdn/video-only.mp4', vcodec: 'avc1', acodec: 'none', height: 1080, protocol: 'https' },
    ],
  };
  const out = pickPlayableFormat(info);
  assert.equal(out.url, 'https://cdn/720.mp4');
  assert.equal(out.protocol, 'https');
});

test('falls back to last format with a url when no combined format', () => {
  const info = {
    protocol: 'https',
    formats: [
      { url: 'https://cdn/a.mp4', vcodec: 'avc1', acodec: 'none', height: 720 },
      { url: 'https://cdn/b.m4a', vcodec: 'none', acodec: 'mp4a' },
    ],
  };
  const out = pickPlayableFormat(info);
  assert.equal(out.url, 'https://cdn/b.m4a');
  assert.equal(out.protocol, 'https');
});

test('returns null when nothing playable', () => {
  assert.equal(pickPlayableFormat({ formats: [] }), null);
  assert.equal(pickPlayableFormat(null), null);
});

test('never answers a picture-only format: a play needs its sound (guard)', () => {
  // YouTube, 2026: no combined format; the last formats are picture-only (AV1 2160p,
  // a VP9 HLS variant). The old fallback played them silent.
  const youtube = {
    formats: [
      { url: 'https://cdn/sb0', vcodec: 'none', acodec: 'none', protocol: 'mhtml' },
      { url: 'https://cdn/140.m4a', vcodec: 'none', acodec: 'mp4a.40.2', protocol: 'https' },
      { url: 'https://cdn/299.mp4', vcodec: 'avc1.64002A', acodec: 'none', height: 1080, protocol: 'https' },
      { url: 'https://cdn/616.m3u8', vcodec: 'vp09.00.40.08', acodec: 'none', height: 1080, protocol: 'm3u8_native' },
      { url: 'https://cdn/401.mp4', vcodec: 'av01.0.13M.08', acodec: 'none', height: 2160, protocol: 'https' },
    ],
  };
  const out = pickPlayableFormat(youtube);
  assert.notEqual(out?.url, 'https://cdn/401.mp4');
  assert.notEqual(out?.url, 'https://cdn/616.m3u8');
  assert.notEqual(out?.url, 'https://cdn/299.mp4');
  for (const f of youtube.formats.filter((x) => x.acodec === 'none' && x.vcodec !== 'none')) {
    assert.equal(pickPlayableFormat({ formats: [f] }), null, f.url);
  }
  assert.equal(pickPlayableFormat({ url: 'https://cdn/v.mp4', vcodec: 'avc1', acodec: 'none' }), null);
});

test('a format whose codecs are not reported (an HLS page stream) still plays, before a sound-only one', () => {
  const out = pickPlayableFormat({ formats: [
    { url: 'https://cdn/radio.m4a', vcodec: 'none', acodec: 'mp4a' },
    { url: 'https://cdn/live.m3u8', protocol: 'm3u8_native' },
  ] });
  assert.deepEqual(out, { url: 'https://cdn/live.m3u8', protocol: 'm3u8_native', kind: 'fallback' });
});
