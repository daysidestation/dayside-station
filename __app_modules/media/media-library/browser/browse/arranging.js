// browse/arranging.js
// Saves the changes made on Arrange, one after another, each with the revision the
// one before it answered with. One person's changes are kept here and not in the page,
// so leaving Arrange loses none. See media-app-technical.md §2.9c.
//
// A change shows at once, before it is saved. When it cannot be saved it still shows, the
// ones after it wait, and `problem` says so until the person tries again or drops it. After a
// 409 everything is read again first, so what waits is made on what the server has now.
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { invalidateApiResources, patchApiResource, peekApiResource, readApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import mediaLog from '../logging/mediaLog.js';
import { displaysPath } from './displaysMemory.js';
import { isAdded, settingsBody, tabsBody, undoOf, whyNot } from './arrangeEdits.js';

const TABS = 'api/v1/media/display-tabs';
const UNDO = `${TABS}/undo`;
const DISPLAYS = displaysPath();
const one = (id) => `${DISPLAYS}/${encodeURIComponent(id)}`;

const isPage = (path) => path.startsWith(DISPLAYS) && !path.includes('/settings?');
const isSettings = (path) => path.startsWith(DISPLAYS) && path.includes('/settings?');
const show = (path, answer) => patchApiResource(path, () => answer, { create: true });
const fresh = (path) => readApiResource(path, { freshMs: 0 });
const refusal = (code, error) => Object.assign(new Error(error), { status: 503, body: { code, error } });

export class Arranging {
  #visit;
  #listeners = new Set();
  #working = false;
  // The change whose answer never came: the server may have made it all the same.
  #unanswered = null;
  #state = Object.freeze({ edits: [], problem: null, done: null });

  constructor(visit) {
    this.#visit = visit;
  }

  subscribe = (listener) => { this.#listeners.add(listener); return () => this.#listeners.delete(listener); };
  /** `{edits: not saved yet, problem: {edit, why, gone}|null, done: {say, revision}|null}` */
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
    if (done?.revision) this.run(undoOf(done));
  };

  dismiss = () => this.#set({ done: null });

  retry = () => {
    this.#set({ problem: null });
    this.#work();
  };

  /** Gives up the change that could not be saved; what waits behind it is saved. */
  drop = () => {
    this.#set({ problem: null, edits: this.#state.edits.slice(1) });
    this.#work();
  };

  async #work() {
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
      mediaLog.arrangeNotSaved({ kind: edit.kind, status: error?.status ?? null, code: error?.body?.code ?? null, error: error?.message });
      if (problem) this.#set({ problem });
      else this.#done(edit, null);
      return;
    }
    // Saved: from here on nothing may say that it is not.
    if (answer) {
      mediaLog.arrangeSaved({ kind: edit.kind });
      invalidateApiResources(isPage);
      if (edit.kind === 'undo') invalidateApiResources(isSettings);
    }
    this.#done(edit, answer);
    if (answer) edit.then?.(answer);
  }

  #done(edit, answer) {
    const edits = this.#state.edits.slice(1);
    const done = !answer || edits.length ? null : edit.kind === 'undo' ? { say: 'Undone', revision: null } : { say: edit.say, revision: answer.revision };
    this.#set({ edits, done });
  }

  /** What there is to change, read when it is not known. */
  async #list() {
    const path = this.#visit.arrangePath;
    const held = peekApiResource(path);
    const all = held?.revision ? held : await fresh(path);
    if (!all?.revision) throw refusal('CANNOT_CHECK', 'Something could not be read just now');
    return all;
  }

  /** A display's settings as they are at `revision`: what is held, or read again. */
  async #settings({ id, take }, revision) {
    const path = this.#visit.settingsPath(id, take);
    const held = peekApiResource(path);
    const settings = held?.revision === revision && !held.pending ? held : await fresh(path);
    if (settings.pending) throw refusal('CANNOT_CHECK', 'Something could not be read just now');
    return settings;
  }

  /** One display. The list's revision is sent: it is what the person saw and changed. */
  async #display(edit, revision) {
    const settings = await this.#settings(edit, revision);
    const body = settingsBody(settings, edit.apply(settings));
    if (!body) return null;
    const { empty, ...answer } = await DaysideAPI(one(edit.id), { revision, ...body, take: edit.take }, 'PUT');
    const path = this.#visit.settingsPath(edit.id, edit.take);
    show(path, answer);
    invalidateApiResources((other) => other !== path && other.startsWith(`${one(edit.id)}/settings?`));
    return this.#listed(answer);
  }

  /** @returns {Promise<Object|null>} the server's answer; null when there was nothing left to change */
  async #save(edit) {
    const all = await this.#list();
    const { revision } = all;
    if (edit.kind === 'display') return this.#display(edit, revision);
    if (edit.kind === 'make') return this.#listed(await DaysideAPI(DISPLAYS, { revision, ...edit.body }, 'POST'));
    let answer;
    if (edit.kind === 'undo') answer = await DaysideAPI(UNDO, { revision: edit.revision }, 'POST');
    else if (edit.kind === 'delete') answer = await DaysideAPI(`${one(edit.id)}?revision=${encodeURIComponent(revision)}`, {}, 'DELETE');
    else {
      const next = edit.apply(all);
      if (!next) throw Object.assign(new Error('gone'), { gone: true });
      const body = tabsBody(all, next);
      if (!body) return null;
      answer = await DaysideAPI(TABS, { revision, ...body }, 'PUT');
    }
    show(this.#visit.arrangePath, answer);
    return answer;
  }

  /** The list again, after a change that answered with something else. */
  async #listed(answer) {
    // It is saved, whatever comes of this: a list that could not be read is read before the next change.
    await fresh(this.#visit.arrangePath).catch(() => patchApiResource(this.#visit.arrangePath, (all) => ({ ...all, revision: null, pending: true })));
    return answer;
  }

  /** What to tell; null when the server has the change already. */
  async #problem(edit, error) {
    if (error?.status === 409) {
      invalidateApiResources(isSettings);
      await fresh(this.#visit.arrangePath).catch(() => null);
    }
    const all = peekApiResource(this.#visit.arrangePath);
    const next = all && (edit.over ?? edit.apply)(all);
    const gone = Boolean(error?.gone || !next);
    // The answer to an earlier try was lost on the way.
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
/** The changes of the person whose `visit` it is. */
export function arrangingOf(visit) {
  const key = `${visit.key} ${visit.person}`;
  if (!kept.has(key)) kept.set(key, new Arranging(visit));
  return kept.get(key);
}
