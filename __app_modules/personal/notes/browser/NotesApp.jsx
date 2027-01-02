import { useEffect, useRef, useState } from 'react';
import { matchPath, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AppChrome, dataOutcome, useCompactViewport } from '@/lib/ui';
import { useHotkey } from '@/lib/hooks/useHotkey.js';
import LoginScreen from '@/modules/Auth/LoginScreen.jsx';
import getLogger from '@/lib/logging/Logger.js';
import useDocumentTitle from '@/hooks/useDocumentTitle.js';
import { DaysideAPI } from '@/lib/api.mjs';
import { subscribeToken } from '@/lib/auth.js';
import { phoneNotSignedIn, phoneRefusedWords } from '@/lib/phoneSignIn.js';
import { useLoadingRegion } from '@/lib/ui/useLoadingRegion.js';
import { useNoteSession, useCurrentNote, useClipKey } from './useNoteSession.js';
import NotebookRail, { NotebookSelect } from './NotebookRail.jsx';
import NoteList from './NoteList.jsx';
import { noteKey } from '../shared/noteKey.mjs';
import { askLayout, askTitle } from './deliver.js';
import { layOut } from './layOut.js';
import NoteReader, { ReaderMessage } from './NoteReader.jsx';
import './NotesApp.scss';

const base = '/api/v1/notes';
const notePath = id => `${base}/${encodeURIComponent(id)}`;

let _logger;
const logger = () => (_logger ??= getLogger().child({ component: 'notes' }));

const refused = error => (phoneNotSignedIn(error) ? { message: phoneRefusedWords() } : error);

const RETRY_SECONDS = [2, 4, 8, 30];
const INBOX = 'Inbox';
const SEARCH_DEBOUNCE_MS = 250;
const MISSING_WORDS = {
  data_api_url: 'the notes service address',
  data_api_token: 'the notes service access token',
  owner: 'which user owns the notes',
};
const missingWords = names => {
  const words = names.map(name => MISSING_WORDS[name] ?? name.replaceAll('_', ' '));
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0];
};

function captureDraft(body, notebooks, filed) {
  if (!body?.trim()) return null;
  const firstLine = body.split(/\r\n|[\r\n]/).map(line => line.trim()).find(Boolean);
  const matches = notebooks.filter(item => !item.parentId && item.title === INBOX);
  return {
    title: Array.from(firstLine).slice(0, 120).join(''),
    body,
    notebookId: filed ? (matches.length === 1 ? matches[0].id : '') : null,
  };
}

export default function NotesApp() {
  const location = useLocation();
  const captureKey = useClipKey(location.key);
  return <SessionNotes key={useNoteSession()} allowCapture={Boolean(captureKey)} />;
}

function SessionNotes({ allowCapture }) {
  const current = useCurrentNote();
  const editingId = useRef(null);
  const [reading, setReading] = useState(true);
  const [notebooks, setNotebooks] = useState(null);
  // False when the notes service files nothing in notebooks: the rail, the picker and the notebook field go away.
  const [filed, setFiled] = useState(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const { key: locationKey, pathname, search: locationSearch } = useLocation();
  const navigate = useNavigate();
  // The note in the page's address, by its short key or its whole ID. The address decides which note is open.
  const addressed = matchPath('/notes/:note', pathname)?.params.note ?? null;
  const goTo = (id, options) => navigate({ pathname: id ? `/notes/${noteKey(id)}` : '/notes', search: locationSearch }, options);
  const handledCapture = useRef(null);
  const [notes, setNotes] = useState(null);
  // The whole list, kept apart from search results so the rail counts never shrink during a search.
  const [allNotes, setAllNotes] = useState(null);
  const allNotesStale = useRef(false);
  const [creatingInbox, setCreatingInbox] = useState(false);
  const [inboxError, setInboxError] = useState(null);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [folder, setFolder] = useState('');
  const [note, setNote] = useState(null);
  const [draft, setDraft] = useState(null);
  const [tidying, setTidying] = useState(false);
  const asking = useRef(null);
  const [loadIssue, setLoadIssue] = useState(null);
  const [detailError, setDetailError] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [opening, setOpening] = useState(null);
  useDocumentTitle(note?.title || 'Notes');
  const readRequest = useRef(null);
  const originalDraft = useRef(null);
  const searchRef = useRef(null);
  // Below the tablet breakpoint one pane shows at a time: the list, or the reader/editor.
  const compact = useCompactViewport();

  // Search as you type: the list follows the field 250 ms after the last key.
  // Enter commits at once; an emptied field restores the full list at once.
  useEffect(() => {
    const next = search.trim();
    if (next === query) return undefined;
    if (!next) { setQuery(''); return undefined; }
    const timer = setTimeout(() => setQuery(next), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search, query]);

  useEffect(() => {
    if (query) logger().debug('notes.search', { length: query.length });
  }, [query]);

  useHotkey('/', () => {
    if (!searchRef.current) return false;
    searchRef.current.focus();
    return undefined;
  });

  useEffect(() => {
    const controller = new AbortController();
    const path = query ? `${base}?q=${encodeURIComponent(query)}` : base;
    let timer = null;
    let attempt = 0;
    let stopWaiting = null;
    setLoadIssue(null);
    const sorted = list => list.notes.toSorted((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    const load = () => {
      if (!current()) return;
      setReading(true);
      setLoadIssue(null);
      stopWaiting?.();
      stopWaiting = null;
      // A search only refetches the whole list when a save or trash has changed it.
      const refreshAll = query && (allNotesStale.current || !allNotes);
      Promise.all([
        DaysideAPI(path, {}, 'GET', { signal: controller.signal }),
        DaysideAPI(`${base}/notebooks`, {}, 'GET', { signal: controller.signal }),
        refreshAll ? DaysideAPI(base, {}, 'GET', { signal: controller.signal }) : null,
      ]).then(([list, folders, whole]) => {
        if (controller.signal.aborted) return;
        if (attempt) logger().info('notes.load.recovered', { attempts: attempt });
        setLoadIssue(null);
        setReading(false);
        setNotes(sorted(list));
        if (!query || whole) {
          setAllNotes(sorted(whole ?? list));
          allNotesStale.current = false;
        }
        setNotebooks(folders.notebooks);
        setFiled(folders.supported !== false);
      }).catch(error => {
        if (controller.signal.aborted || error?.name === 'AbortError') return;
        setReading(false);
        attempt += 1;
        const status = error?.status ?? null;
        logger().warn('notes.load.failed', { status, attempt });
        if (status === 403 || (status === 401 && !phoneNotSignedIn(error))) {
          resetReader();
          setNote(null);
          setNotebooks(null);
          setAllNotes(null);
          setFolder('');
        }
        if (status === 503 && Array.isArray(error.body?.missing) && error.body.missing.length) {
          setNotes(null);
          setLoadIssue({ kind: 'setup', missing: error.body.missing });
        } else if (status === 403) {
          setNotes(null);
          setLoadIssue({ kind: 'refused', words: typeof error.body?.error === 'string' ? error.body.error : 'You can’t open Notes' });
        } else if (phoneNotSignedIn(error)) {
          // The phone is being signed in (lib/phoneSignIn.js). What is open stays, and the read starts again after it.
          setLoadIssue({ kind: 'reconnecting' });
          stopWaiting = subscribeToken(load);
        } else if (status === 401) {
          setNotes(null);
          setLoadIssue({ kind: 'auth' });
        } else {
          setLoadIssue({ kind: 'reconnecting' });
          timer = setTimeout(load, RETRY_SECONDS[Math.min(attempt - 1, RETRY_SECONDS.length - 1)] * 1000);
        }
      });
    };
    load();
    return () => { controller.abort(); clearTimeout(timer); stopWaiting?.(); };
  }, [query, revision]);

  useEffect(() => () => readRequest.current?.abort(), []);

  // What was asked about a draft is of no use once it is saved or left.
  const writing = Boolean(draft);
  useEffect(() => () => { asking.current?.abort(); setTidying(false); }, [writing]);

  const dirty = draft && Object.keys(draft).some(key => draft[key] !== originalDraft.current?.[key]);
  useEffect(() => {
    if (!dirty) return;
    const warn = event => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function leaveEditor() {
    return !dirty || window.confirm('Discard unsaved changes?');
  }

  function editDraft(initial) {
    editingId.current = null;
    originalDraft.current = initial;
    setDraft(initial);
  }

  function resetReader() {
    readRequest.current?.abort();
    setOpening(null);
    setActionError(null);
    setDetailError(null);
  }

  useEffect(() => {
    if (!allowCapture && searchParams.has('new')) {
      // A link may still be waiting for notebooks when the owner changes.
      const cleaned = new URLSearchParams(searchParams);
      cleaned.delete('new');
      setSearchParams(cleaned, { replace: true });
      return;
    }
    if (!notebooks || busy || handledCapture.current === locationKey) return;
    const capture = captureDraft(searchParams.get('new'), notebooks, filed);
    if (!capture) return;
    handledCapture.current = locationKey;
    if (!leaveEditor()) return;
    resetReader();
    setNote(null);
    originalDraft.current = null;
    editingId.current = null;
    setDraft(capture);
    const cleaned = new URLSearchParams(searchParams);
    cleaned.delete('new');
    setSearchParams(cleaned, { replace: true });
  }, [allowCapture, notebooks, filed, busy, dirty, locationKey, searchParams, setSearchParams]);

  function openNote(id) {
    if (!leaveEditor()) return;
    setDraft(null);
    if (addressed && [id, noteKey(id)].includes(addressed)) readNote(id);
    else goTo(id);
  }

  // Once Notes is open to this person, so that a link works after signing in too.
  const opened = notebooks !== null;
  useEffect(() => {
    if (!opened || (draft && addressed && editingId.current && [editingId.current, noteKey(editingId.current)].includes(addressed))) return;
    if (note && addressed && [note.id, noteKey(note.id)].includes(addressed)) return;
    // Back or Forward, with something being written.
    if (!addressed && !note && !opening && !detailError) return;
    if (!leaveEditor()) { goTo(note?.id ?? null); return; }
    setDraft(null);
    if (addressed) { readNote((allNotes ?? notes)?.find(item => noteKey(item.id) === addressed)?.id ?? addressed); return; }
    resetReader();
    setNote(null);
  }, [addressed, opened]); // eslint-disable-line react-hooks/exhaustive-deps

  async function readNote(id) {
    resetReader();
    if (note?.id !== id) setNote(null);
    setOpening(id);
    const controller = new AbortController();
    readRequest.current = controller;
    try {
      const result = await DaysideAPI(notePath(id), {}, 'GET', { signal: controller.signal });
      if (!controller.signal.aborted) setNote(result);
    } catch (error) {
      if (!controller.signal.aborted) {
        if ([401, 403, 404].includes(error.status) && !phoneNotSignedIn(error)) setNote(null);
        setDetailError({ error, id });
      }
    } finally {
      if (!controller.signal.aborted) setOpening(null);
    }
  }

  /**
   * Make the Inbox notebook (the server answers an existing one rather than a
   * second), then write in it: into the open draft when there is one, else a new note.
   */
  async function createInbox() {
    if (creatingInbox) return;
    setCreatingInbox(true);
    setInboxError(null);
    try {
      const { notebook, created } = await DaysideAPI(`${base}/notebooks`, { title: INBOX }, 'POST');
      logger().info('notes.notebook.created', { reused: !created });
      setNotebooks(list => (list?.some(item => item.id === notebook.id) ? list : [...(list ?? []), notebook]));
      if (draft) setDraft(current => ({ ...current, notebookId: notebook.id }));
      else {
        resetReader();
        setNote(null);
        editDraft({ title: '', body: '', notebookId: notebook.id });
      }
      setRevision(value => value + 1);
    } catch (error) {
      logger().warn('notes.notebook.create.failed', { status: error?.status ?? null });
      setInboxError(phoneNotSignedIn(error) ? phoneRefusedWords() : "Couldn't create the Inbox. Try again.");
    } finally {
      setCreatingInbox(false);
    }
  }

  function newNote() {
    if (!leaveEditor()) return;
    resetReader();
    setNote(null);
    if (addressed) goTo(null);
    editDraft({ title: '', body: '', notebookId: filed ? folder || notebooks?.[0]?.id || '' : null });
  }

  async function save(event) {
    event.preventDefault();
    if (busy || loadIssue?.kind === 'refused') return;
    setBusy(true);
    setActionError(null);
    try {
      const id = editingId.current;
      const saved = await DaysideAPI(id ? notePath(id) : base, draft, id ? 'PUT' : 'POST');
      if (!current()) return;
      setNote(saved);
      setDraft(null);
      if (!note) goTo(saved.id);
      allNotesStale.current = true;
      setRevision(value => value + 1);
    } catch (error) {
      setActionError(refused(error));
    } finally {
      setBusy(false);
    }
  }

  /**
   * The words being written, laid out at once, for the person to look at before they save. A title and the layout of lines that no
   * rule can place follow from the station, each only while the person has not changed what it would replace.
   */
  async function tidy() {
    if (busy || tidying) return;
    const { title, body } = draft, about = originalDraft.current, controller = new AbortController();
    const change = (field, was, value) => setDraft(current => (current && !controller.signal.aborted && originalDraft.current === about && current[field] === was ? { ...current, [field]: value } : current));
    asking.current = controller;
    setTidying(true);
    setActionError(null);
    const laid = await layOut(body, { written: true }).catch(() => ({ body, how: 'none', sure: false }));
    if (!current() || controller.signal.aborted) return;
    change('body', body, laid.body);
    const [named, placed] = await Promise.all([
      askTitle(body, controller.signal).catch(() => null).then(found => { if (found) change('title', title, found); return found; }),
      laid.sure ? null : askLayout(body, { markdown: true, signal: controller.signal }).catch(() => null).then(found => { if (found) change('body', laid.body, found); return found; }),
    ]);
    if (controller.signal.aborted) return;
    setTidying(false);
    const changed = (placed ?? laid.body) !== body;
    logger().info('notes.tidied', { how: laid.how, asked: !laid.sure, placed: Boolean(placed), titled: Boolean(named), changed });
    if (!named) setActionError({ message: changed ? 'The text is tidied, but no title was found for it.' : "This note couldn't be tidied. Nothing changed." });
  }

  async function trash() {
    if (busy || !window.confirm(`Move “${note.title}” to the trash?`)) return;
    resetReader();
    setBusy(true);
    setActionError(null);
    try {
      await DaysideAPI(notePath(note.id), {}, 'DELETE');
      if (!current()) return;
      setNote(null);
      goTo(null, { replace: true });
      allNotesStale.current = true;
      setRevision(value => value + 1);
    } catch (error) {
      setActionError(refused(error));
    } finally {
      setBusy(false);
    }
  }

  const notebookName = id => notebooks?.find(item => item.id === id)?.title;
  const notebookOptions = (notebooks ?? []).map(item => <option key={item.id} value={item.id}>
    {item.parentId && notebookName(item.parentId) ? `${notebookName(item.parentId)} / ` : ''}{item.title}
  </option>);
  const visibleNotes = notes?.filter(item => !folder || item.notebookId === folder);
  const source = note?.sourceUrl && URL.canParse(note.sourceUrl) ? new URL(note.sourceUrl) : null;
  const sourceHref = source && ['http:', 'https:'].includes(source.protocol) ? source.href : null;
  const retry = () => setRevision(value => value + 1);

  // List and reader can each leave the compact viewport before their requests settle.
  const listOutcome = dataOutcome({ data: notes, error: loadIssue });
  const scope = JSON.stringify([query, revision]);
  const listTiming = useLoadingRegion('NoteList', 'list', listOutcome, 'api', false, scope);
  useLoadingRegion('NoteList', 'list', reading && notes ? 'loading' : loadIssue ? 'failed' : listOutcome === 'loading' ? 'cancelled' : listOutcome, 'refresh', false, scope);
  const articleOutcome = opening && !note ? 'loading' : detailError ? 'failed' : note ? 'loaded' : 'cancelled';
  const articleTiming = useLoadingRegion('NoteReader', 'article', articleOutcome, 'api', false, addressed);
  useLoadingRegion('NoteReader', 'article', opening && note ? 'loading' : articleOutcome === 'loading' ? 'cancelled' : articleOutcome, 'refresh', false, addressed);

  // Something being written stays open, whoever may not read the list.
  if (loadIssue?.kind === 'refused' && !draft) {
    return <AppChrome app="Notes" width="wide"><section className="notes-app notes-app--blocked" aria-label="Notes">
      <ReaderMessage title={loadIssue.words} action={{ label: 'Check again', onClick: retry }} />
    </section></AppChrome>;
  }

  if (loadIssue?.kind === 'setup' || loadIssue?.kind === 'auth') {
    return <AppChrome app="Notes" width="wide"><section className="notes-app notes-app--blocked" aria-label="Notes">
      {loadIssue.kind === 'setup'
        ? <ReaderMessage title="Notes isn't connected yet" hint={`Still needed: ${missingWords(loadIssue.missing)}.`}
          action={{ label: 'Check again', onClick: retry }} />
        : <div className="notes-app__auth">
          <ReaderMessage title="Sign in to open Notes" />
          <LoginScreen onLogin={retry} />
        </div>}
    </section></AppChrome>;
  }

  if (filed && notebooks?.length === 0 && !draft) {
    return <AppChrome app="Notes" width="wide"><section className="notes-app notes-app--blocked" aria-label="Notes">
      <ReaderMessage title="Start your notes" hint="Every note lives in a notebook, and there are none yet."
        action={{ label: 'Create Inbox and write a note', onClick: createInbox, primary: true, icon: 'plus', busy: creatingInbox }}
        error={inboxError} />
    </section></AppChrome>;
  }

  const empty = !visibleNotes ? null
    : !visibleNotes.length ? (query || folder
      ? { title: 'No notes found', hint: query ? `Nothing matches “${query}”.` : 'This notebook is empty.' }
      : { title: 'No notes yet', hint: 'Press New note to write your first one.' })
    : { title: 'Select a note', hint: 'Choose a note from the list, or press / to search.' };

  const selectFolder = id => {
    logger().debug('notes.notebook.select', { all: !id });
    setFolder(id);
  };
  const readerOpen = Boolean(draft || note || opening || detailError);
  const showList = !compact || !readerOpen;
  const showReader = !compact || readerOpen;
  const backToList = () => {
    if (draft) {
      if (!leaveEditor()) return;
      setDraft(null);
    }
    resetReader();
    setNote(null);
    if (addressed) goTo(null);
    logger().debug('notes.pane.back', {});
  };

  function navigateFromBrand(event) {
    if (busy || !leaveEditor()) {
      event.preventDefault();
      return;
    }
    resetReader();
    setDraft(null);
    setNote(null);
    setSearch('');
    setQuery('');
    setFolder('');
  }

  return <AppChrome app="Notes" width="wide" onBrandNavigate={navigateFromBrand}><section className={`notes-app${compact ? ' notes-app--single' : ''}`} aria-label="Notes">
    {!compact && filed && <NotebookRail loading={listOutcome === 'loading'} timing={listTiming} notebooks={notebooks} notes={allNotes ?? notes} folder={folder} onSelect={selectFolder} />}
    {showList && <NoteList ref={searchRef}
      title={(folder && notebookName(folder)) || 'All notes'}
      picker={compact && filed ? <NotebookSelect notebooks={notebooks} notes={allNotes ?? notes} folder={folder} onSelect={selectFolder} /> : null}
      empty={compact && visibleNotes?.length === 0 ? empty : null}
      search={search}
      onSearchChange={setSearch}
      onSearchSubmit={() => setQuery(search.trim())}
      onSearchClear={() => { setSearch(''); setQuery(''); }}
      notes={visibleNotes}
      outcome={listOutcome}
      timing={listTiming}
      onRetry={retry}
      reconnecting={loadIssue?.kind === 'reconnecting'}
      selectedId={note?.id ?? opening}
      busy={busy}
      notebookName={notebookName}
      onOpen={openNote}
      onNew={newNote}
      newDisabled={busy}
      newPrimary={!draft} />}
    {showReader && <NoteReader
      onBack={compact ? backToList : null}
      draft={draft}
      refusal={loadIssue?.kind === 'refused' ? loadIssue.words : null}
      onCheck={retry}
      onDraftChange={setDraft}
      onSave={save}
      onCancel={() => { if (leaveEditor()) { setDraft(null); setActionError(null); } }}
      busy={busy}
      opening={opening}
      timing={articleTiming}
      detailError={detailError}
      onRetry={() => readNote(detailError.id)}
      note={note}
      actionError={actionError}
      notebookOptions={notebookOptions}
      filed={filed}
      onCreateInbox={createInbox}
      creatingInbox={creatingInbox}
      inboxError={inboxError}
      notebookName={notebookName}
      sourceHref={sourceHref}
      onEdit={() => {
        resetReader();
        setActionError(null);
        editDraft({ title: note.title ?? '', body: note.body ?? '', notebookId: filed ? note.notebookId ?? '' : null });
        editingId.current = note.id;
      }}
      onTidy={tidy}
      tidying={tidying}
      address={note ? `${window.location.origin}/notes/${noteKey(note.id)}` : null}
      onTrash={trash}
      empty={empty} />}
  </section></AppChrome>;
}
