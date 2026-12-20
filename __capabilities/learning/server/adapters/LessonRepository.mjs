import {
  readDirectoryAsync,
  readTextFromPathAsync,
  writeTextFileAsync,
  createHardLinkAsync,
  deleteFileStrictAsync,
} from '#system/utils/FileIO.mjs';
import { preparationStatus } from '../domain/Preparation.mjs';
import { missingCards } from '../../portable/packet.mjs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

// One immutable event per save or publication. A hard link installs a fully
// written event only if no other writer has taken that sequence number.
export class LessonRepository {
  constructor(rootDir) {
    this.rootDir = rootDir;
  }

  async list() {
    const entries = await readDirectoryAsync(this.rootDir, { withFileTypes: true }).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const rows = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^[a-zA-Z0-9_-]{1,128}$/.test(entry.name)) continue;
      const { draft, publications } = await this.read(entry.name);
      if (draft) {
        const { id, objective, author, revision } = draft;
        rows.push({
          id,
          objective,
          author,
          revision,
          ...(publications.some((p) => p.certification) && {
            certified: publications
              .filter((p) => p.certification)
              .map(({ revision, objective, certification }) => ({
                revision,
                objective,
                student: certification.student,
              })),
          }),
          ...(draft.assignment && {
            student: draft.assignment.student,
            due: draft.assignment.due,
            prompt: draft.assignment.prompt,
            shared: !!draft.assignment.shared && !draft.pendingCards?.length && !missingCards(draft).length,
            status: preparationStatus(draft, publications),
            feedback: draft.feedback?.message,
          }),
        });
      }
    }
    return rows;
  }

  async read(id) {
    const directory = join(this.rootDir, id);
    const files = await readDirectoryAsync(directory).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const sequence = files.reduce(
      (max, file) => (/^\d+\.json$/.test(file) ? Math.max(max, parseInt(file, 10)) : max),
      0,
    );
    if (!sequence) return { sequence, draft: null, publications: [] };
    const load = async (n) => JSON.parse(await readTextFromPathAsync(join(directory, n + '.json')));
    // The most recent event indexes the draft and published revisions. Never
    // replay the autosave history just to open one lesson.
    const latest = await load(sequence);
    const draft = latest.draft ?? (await load(sequence - 1)).draft;
    return { sequence, draft, publications: latest.publications };
  }

  async publication(id, entry) {
    const file = join(this.rootDir, id, entry.sequence + '.json');
    return JSON.parse(await readTextFromPathAsync(file)).published;
  }

  async append(id, { sequence, publications }, event) {
    const directory = join(this.rootDir, id);
    const temp = join(directory, randomUUID());
    if (event.published) {
      const { revision, publisher, author, objective, certification } = event.published;
      publications = [
        ...publications,
        { sequence: sequence + 1, revision, publisher, author, objective, certification },
      ];
    }
    await writeTextFileAsync(temp, JSON.stringify({ ...event, publications }), { flag: 'wx', mode: 0o600 });
    try {
      await createHardLinkAsync(temp, join(directory, sequence + 1 + '.json'));
      return true;
    } catch (error) {
      if (error.code === 'EEXIST') return false;
      throw error;
    } finally {
      await deleteFileStrictAsync(temp);
    }
  }
}
