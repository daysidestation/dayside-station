import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { ensureDir } from '#system/utils/FileIO.mjs';

export function openReceipts(root) {
  const directory = join(root, 'system', 'auth', 'activities');
  ensureDir(directory, { mode: 0o700 });
  return new DatabaseSync(join(directory, 'receipts.sqlite'));
}

// Each insert commits independently. A retry can complete a missing personal record.
export class ActivityReceipts {
  constructor(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS activity_group (
        hostId TEXT, activityId TEXT, eventId TEXT, seatId TEXT UNIQUE, link TEXT PRIMARY KEY,
        UNIQUE(hostId, activityId, eventId)
      );
      CREATE TABLE IF NOT EXISTS activity_personal (
        link TEXT PRIMARY KEY, personId TEXT, homeId TEXT, activityId TEXT, bpm INTEGER, reward INTEGER, receipt TEXT
      );
    `);
    this.db = db;
  }

  group({ hostId, activityId, eventId, seatId }) {
    const key = [hostId, activityId, eventId, seatId];
    this.db.prepare('INSERT OR IGNORE INTO activity_group VALUES (?,?,?,?,?)').run(...key, randomUUID());
    return this.db.prepare('SELECT link FROM activity_group WHERE hostId=? AND activityId=? AND eventId=? AND seatId=?')
      .get(...key)?.link;
  }

  personal({ link, personId, homeId, activityId, bpm, reward }) {
    this.db.prepare('INSERT OR IGNORE INTO activity_personal VALUES (?,?,?,?,?,?,?)')
      .run(link, personId, homeId, activityId, bpm, reward, randomUUID());
    return this.db.prepare('SELECT receipt FROM activity_personal WHERE link=? AND personId=? AND homeId=?')
      .get(link, personId, homeId).receipt;
  }
}
