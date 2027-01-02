import { describe, expect, it } from 'vitest';
import {
  bestAudioStream, muxedRung, pickYouTubeRung, youtubeDashManifest, youtubeLadder, youtubeQualityOptions,
} from './youtubeFormats.mjs';
import { PIPED_STREAMS } from './fixtures/pipedStreams.fixture.mjs';

const ladder = () => youtubeLadder(PIPED_STREAMS);
const proxyUrl = (src) => `/api/v1/proxy/stream?${new URLSearchParams({ src })}`;

describe('youtubeLadder: Piped formats onto the quality ladder', () => {
  it('maps each picture-only stream to its rung, best first, H.264 before VP9 and AV1', () => {
    const { rungs } = ladder();
    expect([...rungs.keys()]).toEqual(['1080', '720', '480', '360', '240']);
    expect(rungs.get('1080').itag).toBe(137);
    expect(rungs.get('720').itag).toBe(136);
  });

  it('a 240p stream fills the 240 rung over a 144p one', () => {
    expect(ladder().rungs.get('240').itag).toBe(133);
  });

  it('the sound is the original track in mp4, never the dub; auto is the muxed 360p', () => {
    const { audio, muxed, duration } = ladder();
    expect(audio.url).toContain('itag=140&');
    expect(audio.audioTrackType).toBe('ORIGINAL');
    expect(muxed.itag).toBe(18);
    expect(muxedRung(ladder())).toBe('360');
    expect(duration).toBe(754);
  });

  it('never offers above 1080p', () => {
    const tall = { ...PIPED_STREAMS, videoStreams: [...PIPED_STREAMS.videoStreams,
      { itag: 313, videoOnly: true, mimeType: 'video/webm', codec: 'vp9', width: 3840, height: 2160, bitrate: 9e6, url: 'https://pipedproxy.example/4k', initStart: 0, initEnd: 200, indexStart: 201, indexEnd: 900 }] };
    expect([...youtubeLadder(tall).rungs.keys()][0]).toBe('1080');
  });

  it('a vertical video rungs by its long side', () => {
    const shorts = { duration: 30, audioStreams: PIPED_STREAMS.audioStreams, videoStreams: [
      { itag: 137, videoOnly: true, mimeType: 'video/mp4', codec: 'avc1.640028', width: 1080, height: 1920, bitrate: 3e6, url: 'https://pipedproxy.example/v', initStart: 0, initEnd: 700, indexStart: 701, indexEnd: 900 }] };
    expect([...youtubeLadder(shorts).rungs.keys()]).toEqual(['1080']);
  });

  it('skips streams without byte ranges, and offers no rung without an addressable sound', () => {
    const noRanges = { ...PIPED_STREAMS, videoStreams: PIPED_STREAMS.videoStreams.map(({ initEnd, indexEnd, ...s }) => s) };
    expect(youtubeLadder(noRanges).rungs.size).toBe(0);
    const silent = { ...PIPED_STREAMS, audioStreams: [] };
    expect(youtubeLadder(silent)).toMatchObject({ audio: null });
    expect(youtubeLadder(silent).rungs.size).toBe(0);
  });
});

describe('youtubeQualityOptions', () => {
  it('auto first, each rung as DASH, then audio only', () => {
    expect(youtubeQualityOptions(ladder())).toEqual([
      { id: 'auto' },
      { id: '1080', format: 'dash' }, { id: '720', format: 'dash' }, { id: '480', format: 'dash' },
      { id: '360', format: 'dash' }, { id: '240', format: 'dash' },
      { id: 'audio', format: 'dash' },
    ]);
  });

  it('only auto when nothing is known', () => {
    expect(youtubeQualityOptions(null)).toEqual([{ id: 'auto' }]);
    expect(youtubeQualityOptions(youtubeLadder({ videoStreams: [], audioStreams: [] }))).toEqual([{ id: 'auto' }]);
  });
});

describe('pickYouTubeRung', () => {
  it('auto with no cap keeps today\'s muxed stream', () => {
    expect(pickYouTubeRung(ladder(), { quality: 'auto' })).toEqual({ kind: 'auto' });
    expect(pickYouTubeRung(ladder(), {})).toEqual({ kind: 'auto' });
  });

  it('a rung it has plays that rung, with the sound', () => {
    const pick = pickYouTubeRung(ladder(), { quality: '720' });
    expect(pick).toMatchObject({ kind: 'rung', id: '720' });
    expect(pick.video.itag).toBe(136);
    expect(pick.audio.audioTrackType).toBe('ORIGINAL');
  });

  it('a rung it lacks plays the next one down, and the lowest when all are above', () => {
    const only720 = youtubeLadder({ ...PIPED_STREAMS, videoStreams: PIPED_STREAMS.videoStreams.filter((s) => s.itag === 136) });
    expect(pickYouTubeRung(only720, { quality: '1080' }).id).toBe('720');
    expect(pickYouTubeRung(only720, { quality: '240' }).id).toBe('720');
  });

  it('a maxResolution cap lowers auto or a rung, never raises', () => {
    expect(pickYouTubeRung(ladder(), { quality: 'auto', maxResolution: '480' }).id).toBe('480');
    expect(pickYouTubeRung(ladder(), { quality: '1080', maxResolution: '720p' }).id).toBe('720');
    expect(pickYouTubeRung(ladder(), { quality: '360', maxResolution: '1080' }).id).toBe('360');
  });

  it('audio only is the sound alone', () => {
    const pick = pickYouTubeRung(ladder(), { quality: 'audio' });
    expect(pick.kind).toBe('audio');
    expect(pick.audio.itag).toBe(140);
  });

  it('no formats: an asked rung cannot play, a capped auto plays as today', () => {
    expect(pickYouTubeRung(null, { quality: '720' })).toEqual({ kind: 'none', reason: 'no-dash-formats' });
    expect(pickYouTubeRung(null, { quality: 'audio' })).toEqual({ kind: 'none', reason: 'no-audio-stream' });
    expect(pickYouTubeRung(null, { maxResolution: '480' })).toEqual({ kind: 'auto' });
  });
});

describe('youtubeDashManifest', () => {
  it('one picture and one sound representation, each through the proxy with its byte ranges', () => {
    const pick = pickYouTubeRung(ladder(), { quality: '720' });
    const mpd = youtubeDashManifest({ video: pick.video, audio: pick.audio, duration: 754, proxyUrl });
    expect(mpd).toContain('type="static"');
    expect(mpd).toContain('mediaPresentationDuration="PT754S"');
    expect(mpd).toContain('<Representation id="v136" codecs="avc1.4d401f" bandwidth="2300000" width="1280" height="720" frameRate="30">');
    expect(mpd).toContain('<SegmentBase indexRange="739-2874">');
    expect(mpd).toContain('<Initialization range="0-738"/>');
    expect(mpd).toContain('lang="en"');
    // The source URL is wrapped by the proxy and XML-escaped (& -> &amp;).
    expect(mpd).toContain('<BaseURL>/api/v1/proxy/stream?src=https%3A%2F%2Fpipedproxy.example%2Fvideoplayback%3Fid%3Dfixture%26itag%3D136');
    expect(mpd).not.toMatch(/<BaseURL>https:/);
    expect(mpd.match(/<AdaptationSet/g)).toHaveLength(2);
  });

  it('audio only has the sound adaptation set alone', () => {
    const mpd = youtubeDashManifest({ audio: ladder().audio, duration: 754, proxyUrl });
    expect(mpd.match(/<AdaptationSet/g)).toHaveLength(1);
    expect(mpd).toContain('contentType="audio" mimeType="audio/mp4"');
  });

  it('escapes what XML needs escaped in a proxied URL', () => {
    const mpd = youtubeDashManifest({ audio: ladder().audio, proxyUrl: (u) => `/p?src=${u}` });
    expect(mpd).toContain('sig=a%26b');
    expect(mpd).toContain('id=fixture&amp;itag=140');
  });
});

describe('youtubeDashManifest: VP9 picture codecs', () => {
  const picture = (fields) => ({ itag: 247, videoOnly: true, mimeType: 'video/webm', codec: 'vp9', width: 960, height: 720, fps: 30,
    bitrate: 968608, url: 'https://pipedproxy.example/v', initStart: 0, initEnd: 219, indexStart: 220, indexEnd: 1180, ...fields });
  const codecsOf = (fields) => youtubeDashManifest({ video: picture(fields), audio: ladder().audio, duration: 305, proxyUrl })
    .match(/id="v247" codecs="([^"]*)"/)?.[1];

  // A browser's decodingInfo answers "not supported" to a bare "vp9", and the player then drops the picture.
  it.each([
    ['720p30', {}, 'vp09.00.31.08'],
    ['720p60', { width: 1280, fps: 60 }, 'vp09.00.40.08'],
    ['1080p30', { width: 1920, height: 1080 }, 'vp09.00.40.08'],
    ['1080p60', { width: 1920, height: 1080, fps: 60 }, 'vp09.00.41.08'],
    ['a tall phone video', { width: 1080, height: 1920 }, 'vp09.00.40.08'],
    ['an unknown frame', { width: null, height: null, fps: null }, 'vp09.00.41.08'],
  ])('writes the full codec name for %s', (_, fields, expected) => {
    expect(codecsOf(fields)).toBe(expected);
  });

  it.each(['vp09.00.51.08', 'vp9.2', 'avc1.4d401f', 'av01.0.08M.08'])('leaves %s as it is', (codec) => {
    expect(codecsOf({ codec })).toBe(codec);
  });
});

describe('bestAudioStream', () => {
  it('prefers mp4 over a higher-bitrate opus, and keeps the original over a dub', () => {
    expect(bestAudioStream(PIPED_STREAMS.audioStreams).itag).toBe(140);
    expect(bestAudioStream(PIPED_STREAMS.audioStreams).audioTrackType).toBe('ORIGINAL');
  });
});

describe('pickYouTubeRung: auto with no muxed stream (autoDash)', () => {
  it('the highest rung at or under 720, H.264, said as auto', () => {
    const pick = pickYouTubeRung(ladder(), { quality: 'auto', autoDash: true });
    expect(pick).toMatchObject({ kind: 'rung', id: '720', auto: true });
    expect(pick.video.codec).toMatch(/^avc1/);
  });

  it('under a cap, and the lowest when every rung is above 720', () => {
    expect(pickYouTubeRung(ladder(), { autoDash: true, maxResolution: '360' }).id).toBe('360');
    const only1080 = youtubeLadder({ ...PIPED_STREAMS, videoStreams: PIPED_STREAMS.videoStreams.filter((s) => s.itag === 137) });
    expect(pickYouTubeRung(only1080, { autoDash: true }).id).toBe('1080');
  });

  it('no ladder: nothing to play (never a picture without its sound)', () => {
    expect(pickYouTubeRung(null, { autoDash: true })).toEqual({ kind: 'none', reason: 'no-dash-formats' });
  });
});
