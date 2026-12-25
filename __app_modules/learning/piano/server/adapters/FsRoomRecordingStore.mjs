/**
 * Room recordings on the media drive, as the piano tablet's recorder sends them.
 *
 *   <dir>/incoming/<id>/00000.aac …   pieces, kept until the whole recording is made
 *   <dir>/incoming/<id>/finish.yml    what the tablet said when it was done
 *   <dir>/<id>.m4a, <dir>/<id>.yml    the recording and its details
 *
 * The pieces are cuts of one AAC stream, so joining them end to end loses nothing. A piece
 * counts as stored only once it is whole on disk: the tablet deletes its copy on that answer.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { createLocalFileResource } from '#system/http/streamFile.mjs';
import {
  deleteDirAsync, fileExistsAsync, loadYaml, readDirectoryAsync, removeFileAsync, renameFile, saveYamlToPathAtomic, writeBinaryAtomic,
} from '#system/utils/FileIO.mjs';

const PIECE = /^(\d{5})\.aac$/;
const name = (n) => `${String(n).padStart(5, '0')}.aac`;
const missing = (error) => { if (error.code === 'ENOENT') return null; throw error; };

export class FsRoomRecordingStore {
  #dir; #run;

  /** `run(command, args, options)` answers `{stdout}`. */
  constructor({ dir, run }) {
    if (!dir || typeof run !== 'function') throw new TypeError('FsRoomRecordingStore needs dir and run');
    this.#dir = dir;
    this.#run = run;
  }

  #incoming(id) { return path.join(this.#dir, 'incoming', id); }
  #audio(id) { return path.join(this.#dir, `${id}.m4a`); }
  #details(id) { return path.join(this.#dir, id); }

  async isMade(id) { return fileExistsAsync(this.#audio(id)); }

  async savePiece(id, number, bytes, sha256) {
    if (createHash('sha256').update(bytes).digest('hex') !== sha256) return false;
    writeBinaryAtomic(path.join(this.#incoming(id), name(number)), bytes, { durable: true });
    return true;
  }

  async pieces(id) {
    const files = await readDirectoryAsync(this.#incoming(id)).catch(missing) ?? [];
    return files.map((f) => PIECE.exec(f)?.[1]).filter(Boolean).map(Number).sort((a, b) => a - b);
  }

  saveFinish(id, details) { saveYamlToPathAtomic(path.join(this.#incoming(id), 'finish.yml'), details); }

  finish(id) { return loadYaml(path.join(this.#incoming(id), 'finish')); }

  async incoming() {
    return (await readDirectoryAsync(path.join(this.#dir, 'incoming')).catch(missing) ?? []).sort();
  }

  /** Joins the pieces into one file, checks its length, and only then lets the pieces go. */
  async make(id) {
    const dir = this.#incoming(id);
    const details = this.finish(id);
    if (await this.isMade(id)) {
      // Made before, and stopped before the pieces were cleared.
      await deleteDirAsync(dir, { force: true });
      return { durationMs: details.durationMs };
    }
    const numbers = await this.pieces(id);
    const partial = path.join(this.#dir, `.${id}.m4a`);
    await this.#run('ffmpeg', ['-v', 'error', '-y', '-f', 'aac', '-i', `concat:${numbers.map(name).join('|')}`,
      '-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-movflags', '+faststart', '-f', 'mp4', partial], { cwd: dir });
    const { stdout } = await this.#run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', partial]);
    const madeMs = Math.round(Number(String(stdout).trim()) * 1000);
    if (!(madeMs > 0) || Math.abs(madeMs - details.durationMs) > 2000) {
      await removeFileAsync(partial, { force: true });
      throw new Error(`the joined recording is ${madeMs} ms long, not ${details.durationMs}`);
    }
    saveYamlToPathAtomic(`${this.#details(id)}.yml`, { title: null, startedAt: details.startedAt, endedAt: details.endedAt, durationMs: madeMs, reason: details.reason });
    renameFile(partial, this.#audio(id), { durable: true });
    await deleteDirAsync(dir, { force: true });
    return { durationMs: madeMs };
  }

  async made() {
    const files = await readDirectoryAsync(this.#dir).catch(missing) ?? [];
    const ids = files.filter((f) => f.endsWith('.m4a') && !f.startsWith('.')).map((f) => f.slice(0, -4));
    return ids.map((id) => ({ id, ...(loadYaml(this.#details(id)) ?? {}) }));
  }

  rename(id, title) {
    saveYamlToPathAtomic(`${this.#details(id)}.yml`, { ...(loadYaml(this.#details(id)) ?? {}), title });
  }

  async remove(id) {
    await removeFileAsync(this.#audio(id), { force: true });
    await removeFileAsync(`${this.#details(id)}.yml`, { force: true });
  }

  async audio(id) {
    const file = this.#audio(id);
    return await fileExistsAsync(file) ? createLocalFileResource(file, { mimeType: 'audio/mp4' }) : null;
  }
}
