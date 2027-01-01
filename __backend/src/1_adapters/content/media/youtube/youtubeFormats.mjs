// __backend/src/1_adapters/content/media/youtube/youtubeFormats.mjs
/**
 * A YouTube video's formats (Piped's `/streams/<id>` answer) as the household's quality
 * ladder (`#shared/contracts/media/playbackQuality.mjs`), and the DASH manifest that plays
 * one rung. Pure: no I/O, no clock.
 *
 * YouTube sends sound and picture together only at 360p (the muxed stream `auto` plays).
 * Every other size is a picture-only DASH stream beside a sound-only one, so a rung plays
 * as a one-rung DASH manifest: one picture representation and one sound representation,
 * each a byte-range file (SegmentBase: its init and sidx ranges, which Piped reports).
 * Audio only is the same manifest with the sound alone.
 *
 * Two inputs make the same ladder: Piped's answer as it is, and a yt-dlp `-J` answer
 * through `ytDlpStreams` (same fields, no byte ranges: those are read from each stream's
 * head at mint, `mp4IndexRanges`).
 *
 * Reference: __docs/reference/player/playback-quality.md ("YouTube")
 */
import { QUALITY_RUNGS, qualityIdOf, qualityRung, rungOfFrame } from '#shared/contracts/media/playbackQuality.mjs';

/** The highest rung offered: the same ceiling Plex offers (DEFAULT_MAX_RESOLUTION). */
export const YOUTUBE_MAX_RUNG = '1080';
/**
 * The rung `auto` plays as DASH when a video has no muxed stream (YouTube, 2026, mostly):
 * the highest at or under it, on phones and screens alike, and under any cap.
 */
export const YOUTUBE_AUTO_DASH_CEILING = '720';
/** The format every non-auto option is delivered in (the phone opens it as DASH). */
export const YOUTUBE_RUNG_FORMAT = 'dash';

/** Picture codecs, most widely decoded first (H.264 everywhere; VP9 most places; AV1 last). */
const CODEC_RANK = [/^avc1/i, /^vp0?9/i, /^av01/i];

function codecRank(stream) {
  const codec = String(stream?.codec ?? '');
  const at = CODEC_RANK.findIndex((pattern) => pattern.test(codec));
  return at < 0 ? CODEC_RANK.length : at;
}

/** Whether Piped listed a mirror (the Odysee "LBRY" entry) rather than YouTube's own stream. */
export function isMirrorStream(stream) {
  if (!stream || typeof stream !== 'object') return true;
  if (String(stream.quality ?? '').toUpperCase() === 'LBRY') return true;
  try {
    const host = new URL(String(stream.url ?? '')).hostname;
    return /(^|\.)odycdn\.com$|(^|\.)odysee\.com$|(^|\.)lbry\.(com|tv)$/i.test(host);
  } catch {
    return false;
  }
}

const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);

/** Whether a stream carries its init and index byte ranges (Piped reports them; yt-dlp does not). */
export function hasIndexRanges(stream) {
  const initEnd = num(stream?.initEnd);
  const indexStart = num(stream?.indexStart);
  const indexEnd = num(stream?.indexEnd);
  return initEnd != null && initEnd > 0 && indexStart != null && indexEnd != null && indexEnd > indexStart;
}

/**
 * A stream a DASH manifest can address: a URL and its init and index byte ranges, or an
 * mp4 stream marked `indexProbe` whose ranges are read from its head when it is minted
 * (mp4IndexRanges: the yt-dlp path).
 */
function isAddressable(stream) {
  if (typeof stream?.url !== 'string' || stream.url === '') return false;
  if (hasIndexRanges(stream)) return true;
  return stream.indexProbe === true && /^(video|audio)\/mp4/.test(String(stream.mimeType ?? ''));
}

/** The rung a picture stream fills: its frame, else its quality label ("720p60" -> 720). */
function rungOfStream(stream) {
  const frame = rungOfFrame(stream?.width, stream?.height);
  if (frame) return frame;
  const label = String(stream?.quality ?? '').match(/^(\d{3,4})p/);
  return label ? qualityIdOf(label[1]) : null;
}

/**
 * The sound stream to play with: the original track (not a dub), else an English one, else
 * an untagged one; mp4 (AAC) before others, then the highest bitrate.
 * `{ addressable: true }` keeps only streams a DASH manifest can address.
 */
export function bestAudioStream(streams, { addressable = false } = {}) {
  const usable = (Array.isArray(streams) ? streams : []).filter((s) => s && (!addressable || isAddressable(s)));
  const mp4 = usable.filter((s) => String(s.mimeType ?? '').startsWith('audio/mp4'));
  const pool = mp4.length ? mp4 : usable;
  const best = (list) => [...list].sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0] ?? null;
  return best(pool.filter((s) => s.audioTrackType === 'ORIGINAL'))
    ?? best(pool.filter((s) => String(s.audioTrackLocale ?? '').startsWith('en')))
    ?? best(pool.filter((s) => !s.audioTrackType))
    ?? best(pool);
}

/**
 * The ladder a video's formats make.
 * @param {object} data - Piped's `/streams/<id>` answer
 * @returns {{ rungs: Map<string, object>, audio: object|null, muxed: object|null, duration: number|null }}
 *   `rungs`: rung id -> the picture stream that plays it, best first, never above
 *   YOUTUBE_MAX_RUNG; empty when there is no addressable sound (a rung would be silent).
 *   `audio`: the addressable sound stream (audio only, and the sound beside every rung).
 *   `muxed`: the sound-and-picture stream `auto` plays.
 */
export function youtubeLadder(data) {
  const videoStreams = (data?.videoStreams ?? []).filter((s) => !isMirrorStream(s));
  const audio = bestAudioStream(data?.audioStreams, { addressable: true });
  const muxed = videoStreams.find((s) => !s.videoOnly && String(s.mimeType ?? '').startsWith('video/mp4'))
    ?? videoStreams.find((s) => !s.videoOnly) ?? null;
  const top = qualityRung(YOUTUBE_MAX_RUNG).height;
  const byRung = new Map();
  if (audio) {
    for (const stream of videoStreams) {
      if (!stream.videoOnly || !isAddressable(stream)) continue;
      const id = rungOfStream(stream);
      if (!id || qualityRung(id).height > top) continue;
      const held = byRung.get(id);
      if (!held || better(stream, held)) byRung.set(id, stream);
    }
  }
  const rungs = new Map(QUALITY_RUNGS.filter((r) => byRung.has(r.id)).map((r) => [r.id, byRung.get(r.id)]));
  const duration = num(data?.duration);
  return { rungs, audio, muxed, duration: duration && duration > 0 ? duration : null };
}

/** Within one rung: the more widely decoded codec, then the taller frame (240p over 144p), then the bitrate. */
function better(a, b) {
  const rank = codecRank(a) - codecRank(b);
  if (rank !== 0) return rank < 0;
  const height = (num(a.height) ?? 0) - (num(b.height) ?? 0);
  if (height !== 0) return height > 0;
  return (num(a.bitrate) ?? 0) > (num(b.bitrate) ?? 0);
}

/** The rung `auto` plays (the muxed stream's frame), or null when unknown. */
export function muxedRung(ladder) {
  return ladder?.muxed ? rungOfStream(ladder.muxed) : null;
}

/**
 * What a video announces (spec S5): `auto` first, then each rung it has, best first,
 * then audio only. Only `auto` when there is no rung and no addressable sound.
 */
export function youtubeQualityOptions(ladder) {
  const options = [{ id: 'auto' }];
  if (!ladder) return options;
  for (const id of ladder.rungs.keys()) options.push({ id, format: YOUTUBE_RUNG_FORMAT });
  if (ladder.audio) options.push({ id: 'audio', format: YOUTUBE_RUNG_FORMAT });
  return options;
}

/**
 * Which stream a request plays.
 * - `audio`: the sound alone.
 * - a rung, or `auto` with a `maxResolution` cap: the highest rung the video has at or
 *   below both (the lowest it has when all are above).
 * - `auto` with no cap: `{ kind: 'auto' }`, today's muxed stream.
 * - `auto` on a video with no muxed stream (`autoDash`): a DASH rung, the highest at or
 *   under YOUTUBE_AUTO_DASH_CEILING and any cap (`auto: true` on the answer). Never a
 *   picture without its sound.
 * @param {object|null} ladder - youtubeLadder()
 * @param {{ quality?: string, maxResolution?: string|number, autoDash?: boolean }} request
 * @returns {{ kind: 'auto' } | { kind: 'audio', audio } | { kind: 'rung', id, video, audio, auto? } | { kind: 'none', reason }}
 */
export function pickYouTubeRung(ladder, { quality = 'auto', maxResolution = null, autoDash = false } = {}) {
  const asked = qualityIdOf(quality) ?? 'auto';
  const cap = maxResolution != null ? qualityIdOf(maxResolution) : null;
  if (asked === 'audio') {
    return ladder?.audio ? { kind: 'audio', audio: ladder.audio } : { kind: 'none', reason: 'no-audio-stream' };
  }
  const capped = cap && cap !== 'auto' && cap !== 'audio' ? cap : null;
  if (asked === 'auto' && autoDash) {
    if (!ladder || ladder.rungs.size === 0) return { kind: 'none', reason: 'no-dash-formats' };
    const pick = pickYouTubeRung(ladder, { quality: YOUTUBE_AUTO_DASH_CEILING, maxResolution: capped });
    return { ...pick, auto: true };
  }
  const limits = [asked === 'auto' ? null : asked, capped]
    .filter(Boolean).map((id) => qualityRung(id).height);
  if (!limits.length) return { kind: 'auto' };
  if (!ladder || ladder.rungs.size === 0) {
    // A cap on `auto` that no rung can honour plays as today; an asked rung cannot.
    return asked === 'auto' ? { kind: 'auto' } : { kind: 'none', reason: 'no-dash-formats' };
  }
  const ceiling = Math.min(...limits);
  const ids = [...ladder.rungs.keys()];
  const id = ids.find((rung) => qualityRung(rung).height <= ceiling) ?? ids[ids.length - 1];
  return { kind: 'rung', id, video: ladder.rungs.get(id), audio: ladder.audio };
}

const xml = (value) => String(value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function baseMime(stream, fallback) {
  const mime = String(stream?.mimeType ?? '').split(';')[0].trim();
  return mime || fallback;
}

/** VP9 levels up to the ladder's top: [level, most luma samples a frame, most a second]. */
const VP9_LEVELS = [['31', 983040, 36864000], ['40', 2228224, 83558400], ['41', 2228224, 160432128]];

/**
 * The codec name a browser can judge. Both sources call 8-bit VP9 just "vp9", which a browser's
 * `decodingInfo` refuses as ambiguous: the player then drops the picture and plays the sound alone.
 */
function fullCodec(stream) {
  if (!/^vp0?9$/i.test(stream.codec)) return stream.codec;
  const samples = (num(stream.width) || 1920) * (num(stream.height) || 1080);
  const rate = samples * (num(stream.fps) || 60);
  const level = VP9_LEVELS.find(([, frame, second]) => samples <= frame && rate <= second) ?? VP9_LEVELS.at(-1);
  return `vp09.00.${level[0]}.08`;
}

function representation(stream, { id, proxyUrl, video }) {
  const attrs = [
    `id="${xml(id)}"`,
    stream.codec ? `codecs="${xml(fullCodec(stream))}"` : null,
    `bandwidth="${Math.max(1, Math.round(num(stream.bitrate) ?? 1))}"`,
    video && num(stream.width) ? `width="${num(stream.width)}"` : null,
    video && num(stream.height) ? `height="${num(stream.height)}"` : null,
    video && num(stream.fps) ? `frameRate="${num(stream.fps)}"` : null,
  ].filter(Boolean).join(' ');
  return [
    `      <Representation ${attrs}>`,
    `        <BaseURL>${xml(proxyUrl(stream.url))}</BaseURL>`,
    `        <SegmentBase indexRange="${num(stream.indexStart)}-${num(stream.indexEnd)}">`,
    `          <Initialization range="${num(stream.initStart) ?? 0}-${num(stream.initEnd)}"/>`,
    '        </SegmentBase>',
    '      </Representation>',
  ].join('\n');
}

/**
 * A static, one-period DASH manifest of one picture stream (or none, for audio only) and
 * one sound stream. Each BaseURL is `proxyUrl(stream.url)`: the household's stream proxy,
 * so a player never fetches from YouTube directly.
 * @param {{ video?: object|null, audio: object, duration?: number|null, proxyUrl: (url: string) => string }} input
 */
export function youtubeDashManifest({ video = null, audio, duration = null, proxyUrl }) {
  if (!audio) throw new Error('youtubeDashManifest needs a sound stream');
  const seconds = num(duration);
  const sets = [];
  if (video) {
    sets.push([
      `    <AdaptationSet id="0" contentType="video" mimeType="${xml(baseMime(video, 'video/mp4'))}" subsegmentAlignment="true" subsegmentStartsWithSAP="1">`,
      representation(video, { id: `v${video.itag ?? 0}`, proxyUrl, video: true }),
      '    </AdaptationSet>',
    ].join('\n'));
  }
  const lang = audio.audioTrackLocale ? ` lang="${xml(String(audio.audioTrackLocale).split(/[-_]/)[0])}"` : '';
  sets.push([
    `    <AdaptationSet id="1" contentType="audio" mimeType="${xml(baseMime(audio, 'audio/mp4'))}"${lang} subsegmentAlignment="true" subsegmentStartsWithSAP="1">`,
    representation(audio, { id: `a${audio.itag ?? 0}`, proxyUrl, video: false }),
    '    </AdaptationSet>',
  ].join('\n'));
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011" type="static"'
      + `${seconds && seconds > 0 ? ` mediaPresentationDuration="PT${seconds}S"` : ''} minBufferTime="PT2S">`,
    '  <Period id="0" start="PT0S">',
    ...sets,
    '  </Period>',
    '</MPD>',
    '',
  ].join('\n');
}

/**
 * A yt-dlp `-J` answer in Piped's shape, so `youtubeLadder` maps it with the same rules.
 * Only progressive https files are kept (never the HLS `m3u8_native` variants or the
 * storyboards), mp4 picture and m4a sound only (their index is an mp4 `sidx`, read at
 * mint), and never a DRC sound variant. yt-dlp reports no byte ranges, so every stream is
 * `indexProbe: true`. `tbr` is kbps; `bitrate` is bps, as Piped's.
 * @param {object} info - the yt-dlp `-J` info object (or a probe answer with `formats`)
 * @returns {{ duration: number|null, videoStreams: object[], audioStreams: object[] }}
 */
export function ytDlpStreams(info) {
  const formats = (Array.isArray(info?.formats) ? info.formats : [])
    .filter((f) => f && typeof f.url === 'string' && f.url && f.protocol === 'https' && f.has_drm !== true);
  const has = (codec) => typeof codec === 'string' && codec !== '' && codec !== 'none';
  const bitrate = (f) => Math.round((num(f.tbr) ?? num(f.vbr) ?? num(f.abr) ?? 0) * 1000);
  const videoStreams = [];
  const audioStreams = [];
  for (const f of formats) {
    const id = String(f.format_id ?? '');
    if (has(f.vcodec) && has(f.acodec)) {
      videoStreams.push({ itag: id, url: f.url, videoOnly: false, mimeType: `video/${f.ext === 'webm' ? 'webm' : 'mp4'}`,
        codec: `${f.vcodec}, ${f.acodec}`, width: num(f.width), height: num(f.height), fps: num(f.fps), bitrate: bitrate(f) });
    } else if (has(f.vcodec) && f.ext === 'mp4') {
      videoStreams.push({ itag: id, url: f.url, videoOnly: true, mimeType: 'video/mp4', codec: f.vcodec,
        width: num(f.width), height: num(f.height), fps: num(f.fps), bitrate: bitrate(f),
        quality: f.format_note ?? null, indexProbe: true });
    } else if (has(f.acodec) && !has(f.vcodec) && f.ext === 'm4a' && !/-drc$/i.test(id)) {
      const note = String(f.format_note ?? '');
      audioStreams.push({ itag: id, url: f.url, mimeType: 'audio/mp4', codec: f.acodec, bitrate: bitrate(f),
        audioTrackLocale: f.language ?? null,
        audioTrackType: /original/i.test(note) ? 'ORIGINAL' : (/dubbed/i.test(note) ? 'DUBBED' : null),
        indexProbe: true });
    }
  }
  const duration = num(info?.duration);
  return { duration: duration && duration > 0 ? duration : null, videoStreams, audioStreams };
}

/**
 * The init and index byte ranges of a DASH mp4 file from its first bytes: the init segment
 * is everything before the `sidx` box (ftyp + moov), the index is the `sidx` box. Only box
 * headers are read, so a few KB are enough. Null when no `sidx` header is in `bytes`.
 * @param {Uint8Array} bytes - the file's head
 * @returns {{ initStart: 0, initEnd: number, indexStart: number, indexEnd: number }|null}
 */
export function mp4IndexRanges(bytes) {
  if (!bytes || typeof bytes.length !== 'number') return null;
  const view = new DataView(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength ?? bytes.length);
  let offset = 0;
  while (offset + 8 <= view.byteLength) {
    let size = view.getUint32(offset);
    const type = String.fromCharCode(view.getUint8(offset + 4), view.getUint8(offset + 5), view.getUint8(offset + 6), view.getUint8(offset + 7));
    if (size === 1) {
      if (offset + 16 > view.byteLength) return null;
      size = Number(view.getBigUint64(offset + 8));
    }
    if (size < 8) return null;
    if (type === 'sidx') {
      if (offset === 0) return null;
      return { initStart: 0, initEnd: offset - 1, indexStart: offset, indexEnd: offset + size - 1 };
    }
    if (type === 'moof' || type === 'mdat') return null;
    offset += size;
  }
  return null;
}
