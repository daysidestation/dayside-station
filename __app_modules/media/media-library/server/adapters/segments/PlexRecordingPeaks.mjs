/**
 * Waveform peaks for a whole recording (a concert, 30-90 minutes): the audio is extracted ONCE
 * through Plex with ffmpeg, reduced to one byte per 5 ms, cached on disk, and served in windows.
 * Plex is fragile under load, so one extraction runs at a time app-wide (niced ffmpeg).
 * Reference: __docs/reference/core/content-filter.md (peaks format).
 */
import { execFile } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import { readBinaryFromPathAsync, writeBinaryAsync, renameFileAsync, ensureDirAsync } from '#system/utils/FileIO.mjs';
import { peaksFromPcm, encodePeaks, PEAKS_PER_SEC, peakArgs, selectedAudioIndex } from '../../domain/content-filter/clipPeaks.mjs';

const execFileP = promisify(execFile);
const RETRY_AFTER_MS = 10 * 60_000;
const META_TTL_MS = 5 * 60_000; // Plex is fragile: resolve a recording's part once per 5 minutes
// A body holds at most PEAKS_MAX_CHARS base64 chars = 90 000 bins = 450 s, so a window wider than
// that is clamped to 450 s from `from` (the editor asks again for the next stretch).
const MAX_WINDOW_S = 450;

// Module-level chain: every extraction in the process waits for the one before it.
let chain = Promise.resolve();

/** A Plex URL carries the server token: never let one leave this adapter (log line or API reply). */
export const scrubToken = (text) => String(text ?? '').replace(/(X-Plex-Token=)[^&\s"']+/gi, '$1***');

/**
 * A short, token-free reason for a failure. A failed ffmpeg's message is "Command failed: <the whole
 * command line, Plex URL and token included>" plus its stderr, so the reason is the last stderr line
 * (where ffmpeg says what went wrong), else the message's first line.
 */
export function failureReason(e) {
  const stderr = e?.stderr == null ? '' : String(e.stderr);
  const lines = stderr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let reason = lines.at(-1)
    || (/^Command failed/.test(String(e?.message)) ? `ffmpeg failed${e?.code != null ? ` (exit ${e.code})` : ''}` : null)
    || String(e?.message || e || 'failed').split('\n')[0];
  reason = scrubToken(reason);
  return reason.length > 200 ? `${reason.slice(0, 199)}…` : reason;
}

const defaultRunPcm = async (args) =>
  (await execFileP('nice', ['-n', '19', 'ffmpeg', ...args], { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024, timeout: 15 * 60_000 })).stdout;

export class PlexRecordingPeaks {
  #plex; #cacheDir; #runPcm; #log; #now;
  /** ratingKey -> { promise } while extracting */
  #running = new Map();
  /** ratingKey -> { at, reason } */
  #failed = new Map();
  /** cache file path -> Uint8Array (last one read) */
  #bins = new Map();
  /** ratingKey -> { at, part, file } */
  #resolved = new Map();

  constructor({ plex = null, cacheDir, runPcm = defaultRunPcm, logger = console, now = () => Date.now() } = {}) {
    this.#plex = plex; this.#cacheDir = cacheDir; this.#runPcm = runPcm; this.#log = logger; this.#now = now;
  }

  /** @returns {Promise<{state:'ready',body:object}|{state:'pending'}|{state:'failed',reason:string}>} */
  async window(contentId, from, to) {
    const m = /^plex:(\d+)$/.exec(String(contentId || ''));
    if (!m) return { state: 'failed', reason: 'unsupported source' };
    const ratingKey = m[1];
    if (!this.#plex) return { state: 'failed', reason: 'plex unavailable' };

    const failed = this.#failed.get(ratingKey);
    if (failed) {
      if (this.#now() - failed.at < RETRY_AFTER_MS) return { state: 'failed', reason: failed.reason };
      this.#failed.delete(ratingKey);
    }
    if (this.#running.has(ratingKey)) return { state: 'pending' };

    let part, file;
    const hit = this.#resolved.get(ratingKey);
    if (hit && this.#now() - hit.at < META_TTL_MS) ({ part, file } = hit);
    else {
      try {
        const meta = await this.#plex.getMetadata(ratingKey);
        const item = meta?.MediaContainer?.Metadata?.[0];
        part = item?.Media?.[0]?.Part?.[0];
        if (!part) throw new Error('no media part');
        file = path.join(this.#cacheDir, `${ratingKey}-${part.id}-${part.updatedAt ?? item.updatedAt ?? 0}.peaks`);
        this.#resolved.set(ratingKey, { at: this.#now(), part, file });
      } catch (e) {
        return this.#fail(ratingKey, e);
      }
    }

    const bins = await this.#read(file);
    if (bins) return { state: 'ready', body: slice(bins, from, to) };

    // Re-check after the awaits: another caller may have started it, or just finished it.
    if (this.#bins.has(file)) return { state: 'ready', body: slice(this.#bins.get(file), from, to) };
    if (!this.#running.has(ratingKey)) {
      const run = chain.then(() => this.#extract(ratingKey, part, file));
      chain = run.catch(() => {});
      this.#running.set(ratingKey, run);
      run.then(() => {}, () => {}).finally(() => this.#running.delete(ratingKey));
    }
    return { state: 'pending' };
  }

  async #extract(ratingKey, part, file) {
    try {
      const audio = selectedAudioIndex(part);
      const pcm = await this.#runPcm(peakArgs({ src: this.#plex.buildUrl(part.key), whole: true, audio }));
      const peaks = peaksFromPcm(pcm);
      if (!peaks.length) throw new Error('no audio extracted');
      await ensureDirAsync(this.#cacheDir);
      const tmp = `${file}.tmp`;
      await writeBinaryAsync(tmp, peaks);
      await renameFileAsync(tmp, file);
      this.#bins.clear();
      this.#bins.set(file, peaks);
      this.#log.info?.('content-segments.peaks.ready', { ratingKey, bins: peaks.length });
    } catch (e) {
      this.#fail(ratingKey, e);
    }
  }

  #fail(ratingKey, e) {
    const reason = failureReason(e);
    this.#failed.set(ratingKey, { at: this.#now(), reason });
    this.#log.warn?.('content-segments.peaks.failed', { ratingKey, error: reason });
    return { state: 'failed', reason };
  }

  async #read(file) {
    if (this.#bins.has(file)) return this.#bins.get(file);
    try {
      const buf = await readBinaryFromPathAsync(file);
      const bins = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      this.#bins.clear();
      this.#bins.set(file, bins);
      return bins;
    } catch { return null; }
  }
}

function slice(bins, from, to) {
  const rate = PEAKS_PER_SEC;
  const f = Math.max(0, Number(from) || 0);
  const t = Math.min(Number(to) || 0, f + MAX_WINDOW_S);
  const a = Math.min(bins.length, Math.floor(f * rate));
  const b = Math.max(a, Math.min(bins.length, Math.ceil(t * rate)));
  return encodePeaks({ start: a / rate, end: b / rate, rate, peaks: bins.subarray(a, b) });
}
