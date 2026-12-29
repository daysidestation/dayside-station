import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { ensureDir } from '#system/utils/FileIO.mjs';

export function openReceipts(root) {
  const directory = join(root, 'system', 'auth', 'activities');
  ensureDir(directory, { mode: 0o700 });
  return new DatabaseSync(join(directory, 'receipts.sqlite'));
}

// The group receipt and its personal receipt commit together or not at all, so a
// restart cannot strand an event with only half its evidence.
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

  /**
   * Record one activity. `personal` is null for a guest. Repeating the same
   * call gives the same receipts. Answers null, writing nothing, when the event
   * already belongs to another seat.
   */
  record({ group, personal = null }) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const groupReceipt = this.#group(group);
      const personalReceipt = groupReceipt && personal ? this.#personal({ ...personal, link: groupReceipt }) : null;
      this.db.exec('COMMIT');
      return groupReceipt ? { groupReceipt, personalReceipt } : null;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  #group({ hostId, activityId, eventId, seatId }) {
    const key = [hostId, activityId, eventId, seatId];
    this.db.prepare('INSERT OR IGNORE INTO activity_group VALUES (?,?,?,?,?)').run(...key, randomUUID());
    return this.db.prepare('SELECT link FROM activity_group WHERE hostId=? AND activityId=? AND eventId=? AND seatId=?')
      .get(...key)?.link;
  }

  #personal({ link, personId, homeId, activityId, bpm, reward }) {
    this.db.prepare('INSERT OR IGNORE INTO activity_personal VALUES (?,?,?,?,?,?,?)')
      .run(link, personId, homeId, activityId, bpm, reward, randomUUID());
    return this.db.prepare('SELECT receipt FROM activity_personal WHERE link=? AND personId=? AND homeId=?')
      .get(link, personId, homeId).receipt;
  }
}
