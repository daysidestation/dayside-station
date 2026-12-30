// browse/arranging.js
// Saves the changes made on Arrange, one after another, each with the revision the
// one before it answered with. One person's changes are kept here and not in the page,
// so neither leaving Arrange nor signing out loses any. See media-app-technical.md §2.9c.
//
// A change shows at once, before it is saved. When it cannot be saved it still shows, the
// ones after it wait, and `problem` says so until the person tries again or drops it. After a
// 409 everything is read again first, so what waits is made on what the server has now.
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { invalidateApiResources, patchApiResource, peekApiResource, readApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import mediaLog from '../logging/mediaLog.js';
import { NOBODY, displaysPath } from './displaysMemory.js';
import { isAdded, listedWith, settingsBody, tabsBody, undoOf, whyNot } from './arrangeEdits.js';

// What is on display, as everybody and this person alone sees it: both are on one page.
const isPage = (path) => path.startsWith(displaysPath()) && !path.includes('/settings?');
const show = (path, answer) => patchApiResource(path, () => answer, { create: true });
/** Read now. One that is on its way may have begun before the last save, so it does not count. */
function again(path) {
  invalidateApiResources((other) => other === path);
  return readApiResource(path, { freshMs: 0, followSuperseding: true });
}
// A change made as the page closes is still sent. A browser takes no more than 64 KB that way.
const KEEPALIVE_MOST = 60_000;
const send = (path, data, method) => DaysideAPI(path, data, method, { keepalive: JSON.stringify(data).length < KEEPALIVE_MOST });
const AWAY = 'The sign-in changed before it was saved.';
const refusal = (code, error) => Object.assign(new Error(error), { status: 503, body: { code, error } });

export class Arranging {
  #visit;
  #listeners = new Set();
  #working = false;
  // Somebody else is here, or nobody: nothing is sent until this person is back.
  #away = false;
  // The change whose answer never came: the server may have made it all the same.
  #unanswered = null;
  // What was saved in this visit and can be undone, the last one last: `{say, revision, before, on}`.
  #steps = [];
  #from = null;
  #state = Object.freeze({ edits: [], problem: null, done: null });

  constructor(visit) {
    this.#visit = visit;
  }

  is = (visit) => this.#visit.key === visit.key && this.#visit.person === visit.person;
  /** Its side of a visit: the household's displays, or this person's own (`visit.mine`). */
  sideOf = (visit) => (this.#visit.at === visit.at ? visit : visit.mine);

  #one = (id) => `${this.#visit.at.displays}/${encodeURIComponent(id)}`;
  #isSettings = (path) => path.startsWith(this.#visit.at.displays) && path.includes('/settings?');
  #isHolding = (path) => path.startsWith(`${this.#visit.at.tabs}?title=`);

  /** The sign-in changed. What is not saved waits, and this person is told of it when they are back. */
  leave() {
    this.#away = true;
    this.#set({ done: null });
    this.#hold();
  }

  /** Its person is here, with the addresses of this visit. */
  enter(visit) {
    this.#visit = visit;
    this.#away = false;
  }

  /** What waits while its person is away is not sent by itself later: it may not be what they want any more. */
  #hold() {
    const [edit] = this.#state.edits;
    if (this.#away && edit && !this.#state.problem) this.#set({ problem: { edit, gone: false, why: AWAY } });
  }

  /** Before a change is sent: what was read for it may have taken until somebody else was here. */
  #mine() {
    if (this.#away) throw refusal('AWAY', AWAY);
  }

  subscribe = (listener) => { this.#listeners.add(listener); return () => this.#listeners.delete(listener); };
  /** `{edits: not saved yet, problem: {edit, why, gone}|null, done: {say, undone, next: {say}|null}|null}`. `next`: what Undo would undo */
  snapshot = () => this.#state;

  #set(change) {
    this.#state = Object.freeze({ ...this.#state, ...change });
    for (const listener of this.#listeners) listener();
  }

  /** Makes a change. `then`: called with the server's answer when it is saved. */
  run = (edit, then = null) => {
    this.#set({ edits: [...this.#state.edits, { ...edit, then }], done: null });
    this.#work();
  };

  undo = () => {
    const { done } = this.#state;
    if (done?.next) this.run(undoOf(done.next));
  };

  dismiss = () => this.#set({ done: null });

  retry = () => {
    this.#set({ problem: null });
    this.#work();
  };

  /** Gives up the change that could not be saved; what waits behind it is saved. */
  drop = () => {
    if (this.#state.edits[0]?.kind === 'undo') this.#steps = [];
    this.#set({ problem: null, edits: this.#state.edits.slice(1) });
    this.#work();
  };

  async #work() {
    this.#hold();
    if (this.#working || this.#state.problem) return;
    this.#working = true;
    try {
      while (this.#state.edits.length && !this.#state.problem) await this.#next(this.#state.edits[0]);
    } finally {
      this.#working = false;
    }
  }

  async #next(edit) {
    let answer;
    try {
      answer = await this.#save(edit);
    } catch (error) {
      const problem = await this.#problem(edit, error);
      if (!error?.status || error.restart) this.#unanswered = edit;
      // A refusal's words name what changed: of somebody's own only the kind is logged.
      mediaLog.arrangeNotSaved({ kind: edit.kind, status: error?.status ?? null, code: error?.body?.code ?? null, ...(this.#visit.mine && { error: error?.message }) });
      if (problem) this.#set({ problem });
      else this.#done(edit, null);
      return;
    }
    // Saved: from here on nothing may say that it is not.
    if (answer) {
      mediaLog.arrangeSaved({ kind: edit.kind });
      this.#held(edit, answer);
      invalidateApiResources((path) => isPage(path) || this.#isHolding(path));
      if (edit.kind !== 'display') {
        invalidateApiResources(this.#isSettings);
        this.#ownFollows();
      }
    }
    this.#done(edit, answer);
    if (answer) edit.then?.(answer);
  }

  /** A person's own displays stand on the household's tabs too: after a change to those their list is read before it is changed. */
  #ownFollows() {
    const { mine } = this.#visit;
    if (!mine) return;
    patchApiResource(mine.arrangePath, (all) => (all?.revision ? { ...all, revision: null } : undefined));
    invalidateApiResources((path) => path === mine.arrangePath);
  }

  /** What "Put on display" shows of the title a change was about, as the answer leaves it. */
  #held({ kind, title, id, holds }, answer) {
    const all = peekApiResource(this.#visit.arrangePath);
    if (!title || !all?.revision) return;
    const about = kind === 'make' ? answer.id : id;
    patchApiResource(this.#visit.holdingPath(title), (was) => {
      if (!was?.revision) return undefined;
      const before = new Map(was.displays.map((display) => [display.id, display.holds]));
      return { ...all, displays: all.displays.map((display) => ({ ...display, holds: display.id === about ? holds : before.get(display.id) ?? null })) };
    });
  }

  #done(edit, answer) {
    const edits = this.#state.edits.slice(1);
    const undone = edit.kind === 'undo';
    const now = answer?.revision ?? peekApiResource(this.#visit.arrangePath)?.revision;
    if (undone) this.#steps = this.#steps.slice(0, -1);
    else if (answer) this.#steps = [...this.#steps, { say: edit.say, revision: answer.revision, before: this.#from, on: edit.title ? { title: edit.title, id: edit.id, holds: edit.holds } : null }];
    // The one before it is there to undo only when nobody else has changed anything in between.
    const next = now && this.#steps.at(-1)?.revision === now ? this.#steps.at(-1) : null;
    if (undone && !next) this.#steps = [];
    // A save that was under way as its person left was made; what waited behind it still does.
    const { problem } = this.#state;
    this.#set({ edits, problem: problem && edits.length ? { ...problem, edit: edits[0] } : null, done: this.#away || edits.length || (!answer && !undone) ? null : { say: edit.say, undone, next } });
  }

  /** What there is to change, read when it is not known. */
  async #list() {
    const path = this.#visit.arrangePath;
    const held = peekApiResource(path);
    const all = held?.revision ? held : await again(path);
    if (!all?.revision) throw refusal('CANNOT_CHECK', 'Something could not be read just now');
    return all;
  }

  /** A display's settings as they are at `revision`: what is held, or read again. */
  async #settings({ id, take }, revision) {
    const path = this.#visit.settingsPath(id, take);
    const held = peekApiResource(path);
    const settings = held?.revision === revision && !held.pending ? held : await again(path);
    if (settings.pending) throw refusal('CANNOT_CHECK', 'Something could not be read just now');
    return settings;
  }

  /** One display. The list's revision is sent: it is what the person saw and changed. */
  async #display(edit, revision) {
    const settings = await this.#settings(edit, revision);
    const body = settingsBody(settings, edit.apply(settings));
    if (!body) return null;
    this.#mine();
    const { empty, ...answer } = await send(this.#one(edit.id), { revision, ...body, take: edit.take }, 'PUT');
    const path = this.#visit.settingsPath(edit.id, edit.take);
    show(path, answer);
    invalidateApiResources((other) => other !== path && other.startsWith(`${this.#one(edit.id)}/settings?`));
    return this.#listed(answer);
  }

  /** @returns {Promise<Object|null>} the server's answer; null when there was nothing left to change */
  async #save(edit) {
    const all = await this.#list();
    this.#mine();
    const { revision } = all;
    this.#from = revision;
    if (edit.kind === 'display') return this.#display(edit, revision);
    if (edit.kind === 'make') return this.#listed(await send(this.#visit.at.displays, { revision, ...edit.body }, 'POST'));
    let answer;
    if (edit.kind === 'undo') answer = await send(`${this.#visit.at.tabs}/undo`, { revision: edit.revision }, 'POST');
    else if (edit.kind === 'delete') answer = await send(`${this.#one(edit.id)}?revision=${encodeURIComponent(revision)}`, {}, 'DELETE');
    else {
      const next = edit.apply(all);
      if (!next) throw Object.assign(new Error('gone'), { gone: true });
      const body = tabsBody(all, next);
      if (!body) return null;
      answer = await send(this.#visit.at.tabs, { revision, ...body }, 'PUT');
    }
    show(this.#visit.arrangePath, answer);
    return answer;
  }

  /** The list as a change that answered with one display leaves it. Without an answer to go by it is read before the next change. */
  #listed(answer) {
    patchApiResource(this.#visit.arrangePath, (all) => (answer.revision && !answer.pending ? listedWith(all, answer) : { ...all, revision: null, pending: true }));
    return answer;
  }

  /** What to tell; null when the server has the change already. */
  async #problem(edit, error) {
    // What is there now would be read as whoever is here.
    if (this.#away) return { edit, gone: false, why: error?.body?.code === 'AWAY' ? AWAY : whyNot(error) };
    const late = edit.kind === 'undo' && (error?.status === 409 || error?.status === 404);
    if (error?.status === 409 || late) {
      invalidateApiResources(this.#isSettings);
      await again(this.#visit.arrangePath).catch(() => null);
    }
    const all = peekApiResource(this.#visit.arrangePath);
    const next = all && (edit.over ?? edit.apply)(all);
    const gone = Boolean(error?.gone || !next);
    // The answer to an earlier try was lost on the way.
    if (late && edit === this.#unanswered && all?.revision === edit.before) return null;
    if (error?.status === 409 && edit.kind === 'tabs' && next && !tabsBody(all, next)) return null;
    if (error?.status === 409 && edit.kind === 'display' && next) {
      const settings = await this.#settings(edit, all.revision).catch(() => null);
      if (settings && !settingsBody(settings, edit.apply(settings))) return null;
    }
    if (error?.status === 409 && edit.kind === 'delete' && !next) return null;
    if (error?.status === 409 && edit === this.#unanswered && isAdded(edit, error.body?.changed)) return null;
    return { edit, gone: gone || edit.kind === 'undo' && error?.status >= 400 && error.status < 500, why: whyNot(error) };
  }
}

const kept = new Map();
// A person's changes outlast their sign-in. Nobody signed in is not one person.
const ownerOf = ({ person, key, at }) => `${at.tabs} ${person === NOBODY ? `${key} ` : ''}${person}`;
/** The changes of the person whose `visit` it is: to the household's displays, or with `visit.mine` to their own. */
export function arrangingOf(visit) {
  const key = ownerOf(visit);
  if (!kept.has(key)) kept.set(key, new Arranging(visit));
  return kept.get(key);
}

/** Whose `visit` it is now. Everybody else's changes wait for them; those of somebody not signed in go. */
export function enterArranging(visit) {
  for (const [key, arranging] of kept) {
    if (arranging.is(visit)) continue;
    arranging.leave();
    const side = arranging.sideOf(visit);
    if (key === ownerOf(side)) arranging.enter(side);
    else if (key.endsWith(NOBODY)) kept.delete(key);
  }
}
