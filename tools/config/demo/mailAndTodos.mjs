/**
 * The mail and to-dos behind the organizer's Triage cards, in the shape Gmail and
 * Todoist send them. The cards, the to-do list and tools/config/demo-mail-and-todos.mjs
 * all start from these, so answering a card finds the item it is about.
 */
import fs from 'node:fs';
import path from 'node:path';
import { GmailMailbox } from '../../../__app_modules/personal/triage/server/adapters/GmailMailbox.mjs';
import { normalizeItem } from '../../../__app_modules/personal/work/server/adapters/workObservationProjection.mjs';
import { readContent } from './content.mjs';
import { PREFIX, isoAt } from './personal-files.mjs';
import { historyDates, scriptDay } from './script.mjs';
import { shiftDate } from './random.mjs';

const { cards: CARDS } = readContent('personal/triage');
const CARD_DAYS = 3;
export const PASS_TIME = '05:00';
export const ACCOUNT = 'personal';
export const DOMAIN = 'personal';
export const PROJECT = { id: 'sample-list', name: 'Household', parent_id: null, is_archived: false, is_deleted: false };
export const MAILBOX_FILE = 'demo-seed/mailbox.json';
/** What visitors changed, written only by demo-mail-and-todos.mjs. */
export const CHANGES_FILE = 'demo-seed/mail-and-todos.json';

export const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };

export const todoRow = ({ id, content, description, priority = 1, due = null, createdAt }) => ({
  id, content, description: description ?? '', project_id: PROJECT.id, priority, labels: [], due: due && { date: due, is_recurring: false },
  added_at: createdAt, updated_at: createdAt, completed_at: null, checked: false, is_deleted: false, responsible_uid: null, url: null,
});
/** A row as the app's Todoist collector stores it. */
const collected = (row) => ({
  ...row, projectId: row.project_id, containerId: row.project_id, containerType: 'project', dueDate: row.due?.date ?? null, dueString: null,
  createdAt: Date.parse(row.added_at), modifiedAt: Date.parse(row.updated_at), completedAt: null, assigneeIds: [], isCompleted: false,
});

const mailRow = ({ id, card, at, owner }) => ({
  id, threadId: id, labelIds: ['INBOX'], snippet: card.snippet, internalDate: String(at),
  payload: { headers: Object.entries({
    From: `${card.from.name} <${card.from.address}>`, To: `${owner}@village.example`, Subject: card.title, Date: new Date(at).toUTCString(), 'Message-ID': `<${id}@village.example>`,
  }).map(([name, value]) => ({ name, value })) },
});

/** One mail and one to-do for each of the last three mornings. */
export function triageItems({ today, timeZone, people, happened }) {
  const mornings = historyDates(today).filter((date) => happened(isoAt(date, PASS_TIME, timeZone))).reverse().slice(0, CARD_DAYS);
  return mornings.flatMap((date) => ['email', 'todo'].map((kind) => {
    const card = CARDS[kind][scriptDay(date) % CARDS[kind].length];
    const id = `${PREFIX}${card.id}__${date}`;
    const arrived = isoAt(shiftDate(date, -1), '14:15', timeZone);
    const row = kind === 'email'
      ? mailRow({ id, card, at: Date.parse(arrived), owner: people.organizer })
      : todoRow({ id, content: card.title, description: card.snippet, createdAt: arrived });
    return { kind, date, card, id, row, arrived };
  }));
}

/** The version the app will work out for an item when somebody answers its card. */
export async function versionOf({ kind, row }, { username, timeZone }) {
  if (kind === 'todo') return normalizeItem({ row, provider: 'todoist', accountId: ACCOUNT, observedAt: 0, timezone: timeZone }).version;
  const users = { messages: { get: async () => ({ data: row }) }, threads: { get: async () => ({ data: { messages: [row] } }) } };
  return (await new GmailMailbox({ createClient: async () => ({ users }) }).getMessage(username, row.id)).version;
}

export function writeMailbox(dataDir, username, items) {
  const file = path.join(dataDir, MAILBOX_FILE);
  const text = JSON.stringify({ [username]: items.filter(({ kind }) => kind === 'email').map(({ row }) => row) });
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** The organizer's to-do list as last collected, with what visitors did to it. */
export function todoSnapshot(rows, { dataDir, username, today, timeZone }) {
  const changed = readJson(path.join(dataDir, CHANGES_FILE))[username]?.todos ?? {};
  const tasks = Object.values({ ...Object.fromEntries(rows.map((row) => [row.id, row])), ...changed })
    .filter((row) => !row.checked && !row.is_deleted).map(collected);
  const observedAt = Date.parse(isoAt(today, '00:00', timeZone));
  return {
    schema: 'work-source-snapshot/v1', provider: 'todoist', accountId: ACCOUNT, observedAt, taskCount: tasks.length, tasks,
    containers: [{ id: PROJECT.id, nativeKind: 'project', name: PROJECT.name, parentId: null }],
    coverage: { complete: true, scope: { accountId: ACCOUNT, containerIds: [PROJECT.id], assigneeIds: null }, from: observedAt - 7 * 86_400_000, to: observedAt, reason: null },
  };
}
