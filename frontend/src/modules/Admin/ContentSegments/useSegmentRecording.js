import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DaysideAPI } from '../../../lib/api.mjs';
import { isDirty, leavesOf, setSpan, setFields } from './segmentTree.js';

export const SEGMENTS_API = 'api/v1/admin/content/segments';
export const recordingPath = (folder, file) => `${SEGMENTS_API}/recording?folder=${encodeURIComponent(folder)}&file=${encodeURIComponent(file)}`;

/**
 * A 409's code and the files sharing the work. The API client attaches a parsed body only up to
 * 4 KB, and a `changed` refusal carries the whole current model, so the code is also read from the
 * message (the body's first field).
 */
export function conflictOf(err) {
  if (err?.status !== 409) return null;
  const code = err.body?.code || /"code"\s*:\s*"([\w-]+)"/.exec(String(err.message || ''))?.[1] || null;
  if (!code) return null;
  return { code, sharedBy: Array.isArray(err.body?.sharedBy) ? err.body.sharedBy : [] };
}

/** The server's own words for a refused save: the body's `error`, read from the message when no body came. */
const CODED = ['invalid', 'unsupported', 'unreadable'];
export function saveErrorsOf(err) {
  const body = err?.body ?? (() => {
    const m = / - (\{[\s\S]*\})\s*$/.exec(String(err?.message || ''));
    try { return m ? JSON.parse(m[1]) : null; } catch { return null; }
  })();
  const said = body && CODED.includes(body.code) && typeof body.error === 'string' && body.error
    ? { id: null, code: body.code, message: `Not saved: ${body.error}` } : null;
  // Row errors first (the first one shows on its row), then the server's sentence for the header.
  if (body && Array.isArray(body.errors) && body.errors.length) return said ? [...body.errors, said] : body.errors;
  if (said) return [said];
  return [{ id: null, code: 'save-failed', message: `Not saved: ${err?.message || 'the server did not answer'}` }];
}

const SPAN = ['start', 'end'];
const FACTS = ['name', 'kind', 'song', 'confidence'];
/** Each sent segment's id -> the reply's id for the same segment (play order; the reply renumbers). */
export function idMapOf(sent, reply) {
  const a = leavesOf(sent);
  const c = leavesOf(reply);
  return a.length === c.length ? new Map(a.map((l, i) => [l.id, c[i].id])) : new Map();
}

/**
 * The edits made to `current` since `sent` went to the server, carried onto the server's `reply`.
 * Structural edits wait while a save is in flight, so the three trees hold the same leaves in the
 * same play order and leaf i of each is the same segment (the reply may have renamed its id). Returns
 * null when the leaves do not line up (the caller keeps `current` as it is).
 */
export function carryEdits(sent, current, reply) {
  const a = leavesOf(sent);
  const b = leavesOf(current);
  const c = leavesOf(reply);
  if (a.length !== b.length || b.length !== c.length) return null;
  let out = reply;
  b.forEach((now, i) => {
    const was = a[i];
    const id = c[i].id;
    const touched = [...SPAN, ...FACTS, 'handSet', 'confidenceSet'].some((k) => now[k] !== was[k]);
    if (!touched) return;
    // A touched segment takes its new values and its flags: a hand-set edge stays hand-set (setSpan
    // marks it), a chosen confidence stays chosen (setFields with a confidence marks it).
    if (now.handSet || SPAN.some((k) => now[k] !== was[k])) out = setSpan(out, id, [now.start, now.end]);
    const facts = {};
    FACTS.forEach((k) => { if (now[k] !== was[k]) facts[k] = now[k]; });
    if (now.confidenceSet) facts.confidence = now.confidence;
    if (Object.keys(facts).length) out = setFields(out, id, facts);
  });
  return out;
}

export const AUTOSAVE_MS = 1000;
const LOCAL_UNDO_MAX = 100;

/**
 * One recording's edit state: the server's answer (`data`: model, versions, kinds, chapters,
 * duration, ...), the tree being edited (`root`) against the one loaded (`saved`), and a save that
 * sends `{ versions, model }`. A 409 or 400 keeps the edit: `conflict` / `serverErrors` say why.
 * `revert()` reads the files again and drops the edit.
 *
 * Live editing (owner, 2026-12-07: "everything should be auto-saving"): with `autosave` on (the page
 * turns it off for a read-only or invalid edit), a change saves itself AUTOSAVE_MS after the last
 * one, and once more when the page goes away. `savedAt` is when the last save landed.
 *
 * Going back: every save keeps the pair it replaced as a version (`versions()`, `restore(id)`).
 * `undo()` first steps back through the edits not yet saved (all made against the same file, so
 * their segment positions still hold); past those it restores the version the last save replaced,
 * which a later `redo()` puts back. Local steps are dropped at each save, because a save renumbers
 * the segments and an older tree's positions would no longer match the file.
 */
export function useSegmentRecording(folder, file, { api = DaysideAPI, autosave = false, canSave = null } = {}) {
  const EMPTY = { status: 'loading', error: null, data: null, saved: null, root: null };
  const [state, setState] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(null);
  const [serverErrors, setServerErrors] = useState([]);
  // After a save: { seq, map } (sent id -> reply id), so the page re-finds its selection by play order.
  const [remap, setRemap] = useState(null);
  // A save whose in-flight edits could not be carried onto the reply (they were dropped).
  const [dropped, setDropped] = useState(false);
  const [savedAt, setSavedAt] = useState(null); // when the last save or restore landed
  const path = recordingPath(folder || '', file || '');
  const pathRef = useRef(path);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  // A reload that fails keeps the data on screen; `error` says why (status 'error'). A new
  // recording (another folder / file) starts empty: nothing of the last one stays under its URL.
  const adopt = (data) => setState({ status: 'ready', error: null, data, saved: data.model.root, root: data.model.root });
  const load = useCallback(async () => {
    const asked = path;
    setState((s) => ({ ...s, status: s.data ? s.status : 'loading', error: null }));
    try {
      const data = await api(asked);
      if (!live.current || pathRef.current !== asked) return;
      if (!data?.model) throw new Error('The recording came back without a model.');
      adopt(data);
      setConflict(null);
      setServerErrors([]);
      setDropped(false);
    } catch (error) {
      if (live.current && pathRef.current === asked) setState((s) => ({ ...s, status: 'error', error }));
    }
  }, [api, path]);
  useEffect(() => {
    if (pathRef.current !== path) {
      pathRef.current = path;
      setState(EMPTY); setConflict(null); setServerErrors([]); setDropped(false); setRemap(null);
    }
    if (folder && file) load();
  }, [load, folder, file]); // eslint-disable-line react-hooks/exhaustive-deps

  // Edits not yet saved, oldest first, for undo; redone ones for redo. Cleared by every save.
  const past = useRef([]);
  const future = useRef([]);
  const [redoVersion, setRedoVersion] = useState(null); // the version an undo replaced, for redo
  const [, bumpHistory] = useState(0);
  const setRoot = useCallback((fn) => {
    setServerErrors((e) => (e.length ? [] : e)); // the server's verdict was on the edit before this one
    setDropped(false);
    setState((s) => {
      if (!s.root) return s;
      const next = typeof fn === 'function' ? fn(s.root) : fn;
      if (next === s.root) return s;
      // Idempotent, as React may run an updater twice: the step is recorded once.
      if (past.current[past.current.length - 1] !== s.root) past.current = [...past.current, s.root].slice(-LOCAL_UNDO_MAX);
      future.current = [];
      // An edit after a failed reload: the reload's error no longer describes the page.
      return s.status === 'error' ? { ...s, status: 'ready', error: null, root: next } : { ...s, root: next };
    });
    setRedoVersion(null);
    bumpHistory((n) => n + 1);
  }, []);

  const rootRef = useRef(state.root);
  rootRef.current = state.root;
  const dataRef = useRef(state.data);
  dataRef.current = state.data;
  const save = useCallback(async () => {
    const data = dataRef.current;
    if (!data) return false;
    setSaving(true);
    setDropped(false);
    const sent = rootRef.current;
    const asked = path;
    try {
      const reply = await api(asked, { versions: data.versions, model: { ...data.model, root: sent } }, 'PUT');
      if (!live.current || pathRef.current !== asked) return false;
      const fresh = reply.model.root;
      // Edits made while the save was in flight stay, carried onto what the server now holds (and
      // dirty). When they cannot be lined up, the reply wins and the page says they were dropped.
      const current = rootRef.current;
      const carried = current === sent ? fresh : carryEdits(sent, current, fresh);
      setState({ status: 'ready', error: null, data: reply, saved: fresh, root: carried ?? fresh });
      setDropped(carried == null);
      past.current = []; future.current = []; bumpHistory((n) => n + 1);
      setSavedAt(new Date());
      setRemap((r) => ({ seq: (r?.seq ?? 0) + 1, map: idMapOf(sent, fresh) }));
      setConflict(null);
      setServerErrors([]);
      return true;
    } catch (err) {
      if (!live.current || pathRef.current !== asked) return false;
      const c = conflictOf(err);
      if (c) setConflict(c);
      else setServerErrors(saveErrorsOf(err));
      return false;
    } finally {
      if (live.current) setSaving(false);
    }
  }, [api, path]);

  const dirty = useMemo(() => Boolean(state.saved && state.root && isDirty(state.saved, state.root)), [state.saved, state.root]);

  // Live editing: save a quiet second after the last change; never over a conflict or a refusal
  // (the next edit clears a refusal and tries again).
  const allowed = Boolean(autosave && state.data && state.root && (!canSave || canSave(state.data, state.root)));
  const autoRef = useRef({ allowed, dirty, saving, conflict, refused: serverErrors.length > 0 });
  autoRef.current = { allowed, dirty, saving, conflict, refused: serverErrors.length > 0 };
  useEffect(() => {
    if (!allowed || !dirty || saving || conflict || serverErrors.length) return undefined;
    const id = setTimeout(() => { save(); }, AUTOSAVE_MS);
    return () => clearTimeout(id);
  }, [allowed, dirty, saving, conflict, serverErrors.length, state.root, save]);
  // Leaving the page (or the recording) with a change still waiting saves it on the way out.
  useEffect(() => () => {
    const a = autoRef.current;
    if (a.allowed && a.dirty && !a.saving && !a.conflict && !a.refused) save();
  }, [save]);

  /** The recording's earlier versions, newest first ({ id, at, segments, confidence }). */
  const versions = useCallback(async () => {
    const r = await api(`${SEGMENTS_API}/versions?folder=${encodeURIComponent(folder || '')}&file=${encodeURIComponent(file || '')}`);
    return Array.isArray(r?.versions) ? r.versions : [];
  }, [api, folder, file]);

  /** Put the recording back as version `id`; resolves true when it landed. */
  const restore = useCallback(async (id) => {
    const data = dataRef.current;
    if (!data) return false;
    const asked = path;
    setSaving(true);
    try {
      const reply = await api(`${SEGMENTS_API}/restore?folder=${encodeURIComponent(folder || '')}&file=${encodeURIComponent(file || '')}`,
        { id, versions: data.versions }, 'POST');
      if (!live.current || pathRef.current !== asked) return false;
      adopt(reply);
      past.current = []; future.current = []; bumpHistory((n) => n + 1);
      setConflict(null); setServerErrors([]); setDropped(false); setSavedAt(new Date());
      return true;
    } catch (err) {
      if (!live.current || pathRef.current !== asked) return false;
      const c = conflictOf(err);
      if (c) setConflict(c); else setServerErrors(saveErrorsOf(err).map((e) => ({ ...e, message: e.message.replace(/^Not saved/, 'Not restored') })));
      return false;
    } finally {
      if (live.current) setSaving(false);
    }
  }, [api, path, folder, file]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Step back: an unsaved edit first, else the version the last save replaced. */
  const undo = useCallback(async () => {
    if (past.current.length) {
      const prev = past.current[past.current.length - 1];
      past.current = past.current.slice(0, -1);
      future.current = [rootRef.current, ...future.current];
      setState((s) => ({ ...s, root: prev }));
      bumpHistory((n) => n + 1);
      return 'local';
    }
    if (saving) return null;
    const list = await versions();
    if (!list.length) return null;
    if (!(await restore(list[0].id))) return null;
    const after = await versions();
    setRedoVersion(after[0]?.id ?? null); // the state the undo replaced
    return 'version';
  }, [saving, versions, restore]);

  /** Step forward again: a locally undone edit, else the version the last undo replaced. */
  const redo = useCallback(async () => {
    if (future.current.length) {
      const [next, ...rest] = future.current;
      future.current = rest;
      past.current = [...past.current, rootRef.current];
      setState((s) => ({ ...s, root: next }));
      bumpHistory((n) => n + 1);
      return 'local';
    }
    if (!redoVersion || saving) return null;
    const id = redoVersion;
    setRedoVersion(null);
    return (await restore(id)) ? 'version' : null;
  }, [redoVersion, saving, restore]);

  return {
    ...state, dirty, saving, conflict, serverErrors, remap, dropped, savedAt, autosaving: allowed, setRoot, save, revert: load,
    versions, restore, undo, redo, canUndo: past.current.length > 0 || Boolean(state.data), canRedo: future.current.length > 0 || Boolean(redoVersion),
  };
}

export default useSegmentRecording;
