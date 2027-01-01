/**
 * Admin -> Content -> Content Segments: the in / out points of the pieces in surround recordings,
 * new pieces, and their grouping, saved to the sidecar and work files through
 * /api/v1/admin/content/segments (ops:docs/superpowers/specs/2026-12-07-content-segments-design.md).
 * The library lists the recordings by folder; the editor is one recording.
 */
import { ListShape, PlotShape } from '../../../lib/ui/LoadingLayouts.jsx';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button, Modal, Text, TextInput } from '@mantine/core';
import { IconArrowBackUp, IconArrowForwardUp, IconHistory, IconPlus } from '@tabler/icons-react';
import { DaysideAPI } from '../../../lib/api.mjs';
import { LoadingState, ErrorState, EmptyState, ConfirmModal, Kbd, ProportionBar, ContextMenu } from '../../../lib/ui/index.js';
import { previewStore } from '../../../../../__app_modules/media/media-library/browser/content-filter/adminWorkspace.mjs';
import { validateModel } from '../../../../../shared/contracts/content-segments/editModel.mjs';
import { RangeEditor, MIN_GAP, fineTimecode } from '../shared/media/RangeEditor.jsx';
import { PeaksContext } from '../shared/media/PeaksContext.jsx';
import { markStore, usePendingMark } from '../shared/media/markStore.js';
import { useUnsavedGuard } from '../shared/useUnsavedGuard.js';
import { setSpan, setSpanJoined, joinStarts, setFields, addSegment, deleteSegment, groupSegments, ungroup, renameGroup, leavesOf, neighboursOf, splitSegment, gapsOf } from './segmentTree.js';
import { SEGMENTS_API, useSegmentRecording } from './useSegmentRecording.js';
import { useRecordingPeaks } from './useRecordingPeaks.js';
import { useSegmentKeys } from './useSegmentKeys.js';
import { SegmentTree, ConfidenceLegend, effectiveConfidence } from './SegmentTree.jsx';
import { SegmentLane } from './SegmentLane.jsx';
import { SegmentFields } from './SegmentFields.jsx';
import { SegmentPlayer } from './SegmentPlayer.jsx';
import '../ContentFilter/ContentFilterAdmin.scss'; // the timing strip's and the pending mark's styles
import './ContentSegmentsAdmin.scss';

export const editPath = (folder, file) => `/admin/content/segments/edit?folder=${encodeURIComponent(folder)}&file=${encodeURIComponent(file)}`;

const titleCase = (slug) => slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
/** "christmas/tabernacle" -> { name: "Tabernacle", parent: "Christmas" }. */
export const folderTitle = (folder) => {
  const parts = String(folder).split('/').filter(Boolean);
  return { name: titleCase(parts.at(-1) || folder), parent: parts.length > 1 ? parts.slice(0, -1).map(titleCase).join(' / ') : null };
};
/** A file that starts with a year ("1995-…") is a dated recording; the year leads its row. */
const yearOf = (file) => /^(\d{4})[-_]/.exec(file || '')?.[1] || null;
const CONF_PARTS = (c = {}) => [
  { label: 'checked by ear', value: c.verified ?? 0, tone: 'success' },
  { label: 'one signal', value: c.derived ?? 0, tone: 'info' },
  { label: 'guessed', value: c.guessed ?? 0, tone: 'warning' },
  { label: 'not marked', value: c.other ?? 0, tone: 'neutral' },
];
/** What a row asks of the editor: how many pieces still lean on a guess, or that none do. */
const todo = (r) => {
  if (r.readOnly) return `Read only: ${r.readOnly}`;
  if (!r.segments) return 'No pieces yet';
  const left = (r.confidence?.guessed ?? 0) + (r.confidence?.other ?? 0);
  return left ? `${left} to check` : 'Checked';
};

/** Each folder of surround recordings, its recordings with how far their timings have been checked. */
export function ContentSegmentsLibrary() {
  const [state, setState] = useState({ loading: true, error: null, folders: [] });
  const [q, setQ] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    DaysideAPI(`${SEGMENTS_API}/folders`)
      .then((r) => { if (live) setState({ loading: false, error: null, folders: Array.isArray(r?.folders) ? r.folders : [] }); })
      .catch((error) => { if (live) setState({ loading: false, error, folders: [] }); });
    return () => { live = false; };
  }, [attempt]);
  const needle = q.trim().toLowerCase();
  const shown = useMemo(() => state.folders.map((f) => ({
    ...f,
    recordings: f.recordings.filter((r) => !needle || `${f.folder} ${r.title} ${r.file}`.toLowerCase().includes(needle)),
  })).filter((f) => f.recordings.length), [state.folders, needle]);
  if (state.loading) return <LoadingState componentId="ContentSegmentsLibrary" regionId="list"
    placeholder={ContentSegmentsLibraryListShape} label="recordings" />;
  if (state.error) return <ErrorState title="The recordings did not load" error={state.error}
    onRetry={() => { setState({ loading: true, error: null, folders: [] }); setAttempt((n) => n + 1); }} />;
  if (!state.folders.length) return <EmptyState title="No recordings with segments" hint="Surround sidecars that name a work file show up here." />;
  return (
    <div className="cs-library" role="region" aria-label="Content segments library">
      <header className="cs-library__head">
        <div className="cs-library__intro">
          <h2 className="cs-library__title">Content Segments</h2>
          <p className="cs-library__lede">Fix where each piece starts and ends. A piece you check by ear joins the shuffle.</p>
        </div>
        <TextInput size="sm" aria-label="Search recordings" placeholder="Search recordings" value={q} onChange={(e) => setQ(e.currentTarget.value)} className="cs-library__search" />
      </header>
      <p className="cs-library__legend"><ConfidenceLegend /></p>
      {shown.map((f) => {
        const t = folderTitle(f.folder);
        const pieces = f.recordings.reduce((n, r) => n + (r.segments || 0), 0);
        const verified = f.recordings.reduce((n, r) => n + (r.confidence?.verified ?? 0), 0);
        return (
          <section key={f.folder} className="cs-shelf" aria-label={f.folder}>
            <header className="cs-shelf__head">
              <h3 className="cs-shelf__name">{t.parent ? <span className="cs-shelf__parent">{t.parent}</span> : null}{t.name}</h3>
              <span className="cs-shelf__sum">{`${f.recordings.length === 1 ? '1 recording' : `${f.recordings.length} recordings`}, ${verified} of ${pieces} pieces checked by ear`}</span>
            </header>
            <ul className="cs-shelf__list">
              {f.recordings.map((r) => {
                const year = yearOf(r.file);
                const left = todo(r);
                return (
                  <li key={r.file} data-recording={r.file} className={r.readOnly ? 'is-readonly' : undefined}>
                    <Link to={editPath(f.folder, r.file)} className="cs-shelf__row" aria-label={r.title || r.file}>
                      <span className="cs-shelf__year">{year || ''}</span>
                      <span className="cs-shelf__title">{r.title || r.file}</span>
                      <ProportionBar className="cs-shelf__bar" parts={CONF_PARTS(r.confidence)} total={r.segments || 0} />
                      <span className="cs-shelf__count" data-confidence={`${r.confidence?.verified ?? 0} / ${r.confidence?.derived ?? 0} / ${r.confidence?.guessed ?? 0}`}>{r.segments}</span>
                      <span title={left} className={`cs-shelf__todo${left === 'Checked' ? ' is-done' : ''}${r.readOnly ? ' is-readonly' : ''}`}>{left}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {!shown.length ? <p className="cs-library__none">Nothing matches the search.</p> : null}
    </div>
  );
}

const round2 = (v) => Math.round(v * 100) / 100;
/** Live editing saves an edit only when the file allows it and the edit validates. */
const canSave = (data, root) => !data.model.readOnly && validateModel({ ...data.model, root }, { duration: data.duration, kinds: data.kinds || [] }).ok;
const GAP_MIN_SEC = 5;
const clockOf = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const whenOf = (iso) => {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })
    : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};
export const CHANGED_TEXT = 'Changed elsewhere. Reload to see it; your edits are still here.';
export const sharedText = (files) => `This work is shared with ${files.join(', ')}; times can change here, but adding, removing or grouping must be done in the work file.`;
const WAVE_TEXT = { pending: 'Waveform: reading the audio…', none: 'No waveform for this recording.' };

/** The page: ?folder=&file= name the recording. */
export function ContentSegmentsEditor() {
  const [params] = useSearchParams();
  const folder = params.get('folder') || '';
  const file = params.get('file') || '';
  const rec = useSegmentRecording(folder, file, { autosave: true, canSave });
  useUnsavedGuard(rec.dirty, { label: `content-segments:${folder}/${file}` });
  if (!folder || !file) return <EmptyState title="No recording named" hint="Open a recording from the Content Segments list." />;
  if (rec.status === 'error' && !rec.data) return <ErrorState title="The recording did not load" error={rec.error} onRetry={() => window.location.reload()} />;
  if (!rec.data) return <LoadingState componentId="ContentSegmentsEditor" regionId="plot"
    placeholder={ContentSegmentsEditorPlotShape} label="recording" />;
  return <Editor key={`${folder}/${file}`} rec={rec} />;
}

/** The clock's time, read four times a second for the transport. */
function useClockText() {
  const [t, setT] = useState(null);
  useEffect(() => { const id = setInterval(() => setT(previewStore.currentTime()), 250); return () => clearInterval(id); }, []);
  return t == null ? '–' : fineTimecode(t);
}

function Editor({ rec }) {
  const { data, root, saved } = rec;
  // A start-timed recording (classical, drama) stores only in points: each piece ends where the next
  // begins. Its boundaries are shared, so a time edit moves the neighbour's edge too, and every other
  // edit re-derives the ends from the starts.
  const joined = data.model.timing === 'starts';
  const spanOp = joined ? setSpanJoined : setSpan;
  // The last piece of a start-timed recording with no end of music runs to the end of the video.
  const endOf = (l) => (Number.isFinite(l.end) ? l.end : (Number.isFinite(data.duration) ? data.duration : l.start + 60));
  const setRoot = useMemo(() => (joined
    ? (fn) => rec.setRoot((r) => { const n = typeof fn === 'function' ? fn(r) : fn; return n === r ? r : joinStarts(n); })
    : rec.setRoot), [joined, rec.setRoot]);
  const readOnly = data.model.readOnly || null;
  // A work shared with other recordings: times and names change here; adding, removing and
  // grouping are refused by the server, so they are off from the start.
  const sharedBy = Array.isArray(data.sharedBy) ? data.sharedBy : [];
  const shared = sharedBy.length ? sharedText(sharedBy) : null;
  const [hand, setHand] = useState(null);
  const [run, setRun] = useState([]);
  const [activeEdge, setActiveEdge] = useState(0);
  const [pendingOut, setPendingOut] = useState(null);
  const [notice, setNotice] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [grouping, setGrouping] = useState(null); // the title being typed, or null
  const [focusName, setFocusName] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const nameRef = useRef(null);
  const mark = usePendingMark();
  const clockText = useClockText();
  const { hook: peaksHook, status: waveStatus } = useRecordingPeaks(data.contentId);
  useEffect(() => () => markStore.set(null), []);

  const leaves = useMemo(() => leavesOf(root), [root]);
  const seg = leaves.find((l) => l.id === hand) || null;
  const savedSeg = useMemo(() => leavesOf(saved).find((l) => l.id === hand) || null, [saved, hand]);
  const chapters = Array.isArray(data.chapters) ? data.chapters : [];
  const validation = useMemo(() => validateModel({ ...data.model, root }, { duration: data.duration, kinds: data.kinds || [] }), [data, root]);
  const firstError = rec.serverErrors[0] || validation.errors.find((e) => e.code !== 'read-only') || null;
  // The header carries a refusal with no row: a row error's own, or the server's sentence beside row errors.
  const headError = firstError && !firstError.id ? firstError : rec.serverErrors.find((e) => !e.id) || null;
  const canSaveNow = !readOnly && validation.ok;

  // A save renumbers the segments (the file's ids are by position): re-find the hand and the run by
  // play order in the reply, so they stay on the same pieces. An id that is simply gone (a reload
  // after a delete) drops the hand.
  const remapSeq = useRef(0);
  useLayoutEffect(() => {
    const ids = new Set(leaves.map((l) => l.id));
    const fresh = rec.remap && rec.remap.seq !== remapSeq.current ? rec.remap.map : null;
    if (fresh) remapSeq.current = rec.remap.seq;
    const move = (id) => (fresh ? fresh.get(id) : id);
    setHand((h) => { if (h == null) return h; const n = move(h); return n && ids.has(n) ? n : null; });
    setRun((r) => { const n = r.map(move).filter((id) => id && ids.has(id)); return n.length === r.length && n.every((id, i) => id === r[i]) ? r : n; });
  }, [rec.remap, leaves]);
  useEffect(() => { if (focusName && seg) { nameRef.current?.focus(); setFocusName(false); } }, [focusName, seg]);

  const select = (id, { shift = false, seek = true } = {}) => {
    setNotice(null);
    if (shift && hand) {
      const a = leaves.findIndex((l) => l.id === hand);
      const b = leaves.findIndex((l) => l.id === id);
      setRun(leaves.slice(Math.min(a, b), Math.max(a, b) + 1).map((l) => l.id));
      return;
    }
    setHand(id); setRun([id]);
    markStore.set(null); setPendingOut(null);
    const l = leaves.find((x) => x.id === id);
    if (seek && l && Number.isFinite(l.start)) previewStore.seekTo(l.start);
  };

  /** Move the in-hand segment's edge to `t`, within its neighbours; a reason when it cannot. */
  const setEdge = (edge, t) => {
    if (!seg) return 'Pick a segment first.';
    if (readOnly) return `Read only: ${readOnly}`;
    if (t == null) return 'Play the recording first.';
    const v = round2(t);
    const { prev, next } = neighboursOf(root, seg.id);
    if (edge === 0 && Number.isFinite(seg.end) && v > seg.end - MIN_GAP) return 'The in point must come before the out point.';
    if (edge === 1 && Number.isFinite(seg.start) && v < seg.start + MIN_GAP) return 'The out point must come after the in point.';
    if (edge === 1 && !Number.isFinite(seg.start)) return 'Set its in point first.';
    // Shared boundaries (start-timed): an edge may move up to the far edge of the neighbour it shares.
    if (joined) {
      if (edge === 0 && prev && v < prev.start + MIN_GAP) return `That crosses ${prev.name || 'the segment before'}.`;
      if (edge === 1 && next && Number.isFinite(next.end) && v > next.end - MIN_GAP) return `That crosses ${next.name || 'the segment after'}.`;
    } else {
      if (edge === 0 && prev && v < prev.end) return `That crosses ${prev.name || 'the segment before'}.`;
      if (edge === 1 && next && v > next.start) return `That crosses ${next.name || 'the segment after'}.`;
    }
    setRoot((r) => spanOp(r, seg.id, edge === 0 ? [v, seg.end] : [seg.start, v]));
    setActiveEdge(edge);
    return null;
  };
  const say = (msg) => { setNotice(msg); return Boolean(msg); };
  // While a save is in flight only times and fields change: the reply renames new segments, and
  // the edits made meanwhile are carried onto it leaf by leaf (useSegmentRecording carryEdits).
  const busy = rec.saving ? 'Saving. Add, delete or group once it is done.' : null;
  // A structural edit made while a save is in flight waits for it, then runs (live editing saves
  // often, so refusing would get in the way).
  const waiting = useRef([]);
  const whenIdle = (fn) => { if (rec.saving) waiting.current.push(fn); else fn(); };
  useEffect(() => {
    if (rec.saving || !waiting.current.length) return;
    const run = waiting.current; waiting.current = [];
    run.forEach((fn) => fn());
  }, [rec.saving]); // eslint-disable-line react-hooks/exhaustive-deps

  const gaps = useMemo(() => gapsOf(root, { min: GAP_MIN_SEC, duration: data.duration }), [root, data.duration]);
  const structureOff = readOnly ? `Read only: ${readOnly}` : shared;
  /** Add a segment filling a gap, take it in hand and focus its name. */
  const fillGap = (g) => {
    if (structureOff) { say(structureOff); return; }
    whenIdle(() => {
      const made = addSegment(rec.root ?? root, [round2(g.start), round2(g.end)]);
      setRoot(made.root);
      setHand(made.id); setRun([made.id]); setNotice(null); setFocusName(true);
      previewStore.jumpToCue({ in: g.start });
    });
  };
  /** Cut segment `id` in two at the playhead. */
  const splitAt = (id, t = previewStore.currentTime()) => {
    if (structureOff) { say(structureOff); return; }
    if (t == null) { say('Play the recording to where the new segment starts, then split.'); return; }
    whenIdle(() => {
      const made = splitSegment(rec.root ?? root, id, round2(t), MIN_GAP);
      if (!made.id) { say('Put the playhead inside the segment to split it.'); return; }
      setRoot(made.root);
      setHand(made.id); setRun([made.id]); setNotice(null); setFocusName(true);
    });
  };
  /** At the playhead: split the segment under it, or fill the gap it is in. */
  const addAtPlayhead = () => {
    const t = previewStore.currentTime();
    if (t == null) { say('Play the recording to where the new segment goes.'); return; }
    const under = leaves.find((l) => Number.isFinite(l.start) && l.start < t && t < l.end);
    if (under) { splitAt(under.id, t); return; }
    const gap = gapsOf(root, { min: 0, duration: data.duration }).find((g) => g.start <= t && t <= g.end);
    if (gap && gap.end - gap.start >= MIN_GAP * 2) fillGap(gap);
    else say('There is no room at the playhead for a new segment.');
  };
  /** Mark a segment's times as checked by ear without moving them. */
  const markChecked = (id) => {
    if (readOnly) { say(`Read only: ${readOnly}`); return; }
    setRoot((r) => setFields(r, id, { confidence: 'verified' }));
  };

  // Right-click menus on a segment (list or lane) and on a group header.
  const [menu, setMenu] = useState(null); // { id, x, y, group?, rename? }
  const openMenu = (id, at) => { if (!at.group) select(id, { seek: false }); setMenu({ id, ...at }); };
  const menuItems = () => {
    if (!menu) return [];
    if (menu.group) {
      const g = (function find(nodes) { for (const n of nodes) { if (n.id === menu.id) return n; if (n.children) { const f = find(n.children); if (f) return f; } } return null; })(root);
      return [{ title: g?.title || 'Untitled group' },
        { label: 'Rename', onSelect: () => menu.rename?.(), disabled: Boolean(readOnly) },
        { label: 'Ungroup', onSelect: () => doUngroup(menu.id), disabled: Boolean(structureOff) }];
    }
    const l = leaves.find((x) => x.id === menu.id);
    if (!l) return [];
    const t = previewStore.currentTime();
    const inside = t != null && l.start + MIN_GAP < t && t < l.end - MIN_GAP;
    const nextGap = gaps.find((gp) => gp.before?.id === l.id) || null;
    return [
      { title: l.name || 'New segment' },
      { label: 'Play segment', keys: 'P', onSelect: () => previewStore.playSpan(l.start, l.end) },
      { label: 'Go to its start', onSelect: () => previewStore.jumpToCue({ in: l.start }) },
      { label: 'Mark as checked', keys: 'V', onSelect: () => markChecked(l.id), disabled: Boolean(readOnly) || effectiveConfidence(l) === 'verified' },
      'divider',
      { label: inside ? 'Split at playhead' : 'Split at playhead (move the playhead inside first)', keys: 'S', onSelect: () => splitAt(l.id), disabled: Boolean(structureOff) || !inside },
      { label: nextGap ? 'Add a segment in the gap after it' : 'Add a segment after it (no gap)', onSelect: () => nextGap && fillGap(nextGap), disabled: Boolean(structureOff) || !nextGap },
      { label: run.length > 1 ? `Group the ${run.length} selected` : 'Group…', onSelect: () => setGrouping(''), disabled: Boolean(structureOff) },
      'divider',
      { label: 'Delete segment', keys: 'Delete', danger: true, onSelect: () => setConfirmDelete(true), disabled: Boolean(structureOff) },
    ];
  };

  // History: earlier versions of the files, any of which can be put back.
  const [history, setHistory] = useState(null); // null (shut) | { loading } | { list } | { error }
  const openHistory = async () => {
    setHistory({ loading: true });
    try { setHistory({ list: await rec.versions() }); } catch (error) { setHistory({ error }); }
  };
  const restoreVersion = async (id) => {
    const ok = await rec.restore(id);
    if (ok) { setHistory(null); setHand(null); setRun([]); say(`Restored the version from ${whenOf(history?.list?.find((v) => v.id === id)?.at || new Date())}. Undo puts back what it replaced.`); }
  };
  const undo = async () => { const r = await rec.undo(); if (r === 'version') say('Undone: the last save was put back.'); else if (!r) say('Nothing to undo.'); };
  const redo = async () => { const r = await rec.redo(); if (r === 'version') say('Redone.'); else if (!r) say('Nothing to redo.'); };
  const commitMark = () => {
    if (mark == null) return;
    if (readOnly) { say(`Read only: ${readOnly}`); return; }
    if (busy) { say(busy); return; }
    if (shared) { say(shared); return; }
    const now = previewStore.currentTime();
    const out = pendingOut ?? (now != null && now > mark + MIN_GAP ? round2(now) : null);
    if (out == null) { say('Press O at the end of the new segment first.'); return; }
    if (leaves.some((l) => l.start < out && mark < l.end)) { say('The new segment crosses another one. Mark it in a gap.'); return; }
    const made = addSegment(root, [mark, out]);
    setRoot(made.root);
    markStore.set(null); setPendingOut(null);
    setHand(made.id); setRun([made.id]); setNotice(null); setFocusName(true);
  };

  /** The next (+1) or previous (-1) timed cut goes in hand and plays from just before its in point. */
  const stepCut = (dir) => {
    const timed = leaves.filter((l) => Number.isFinite(l.start));
    if (!timed.length) return;
    const at = timed.findIndex((l) => l.id === hand);
    const now = previewStore.currentTime() ?? 0;
    // With nothing in hand, start from the playhead: the first cut after it (or before it, going back).
    const i = at >= 0 ? at + dir
      : dir > 0 ? timed.findIndex((l) => l.start > now) : timed.map((l) => l.start < now).lastIndexOf(true);
    const l = timed[i];
    if (!l) { say(dir > 0 ? 'That was the last cut.' : 'That was the first cut.'); return; }
    select(l.id, { seek: false });
    previewStore.jumpToCue({ in: l.start });
  };

  useSegmentKeys({
    togglePlay: () => previewStore.togglePlay(),
    playCut: () => { if (seg) previewStore.playSpan(seg.start, seg.end); },
    markIn: () => {
      const t = previewStore.currentTime();
      if (seg) { say(setEdge(0, t)); return; }
      if (readOnly) { say(`Read only: ${readOnly}`); return; }
      if (shared) { say(shared); return; }
      if (t == null) { say('Play the recording first.'); return; }
      markStore.set(round2(t)); setPendingOut(null); setNotice(null);
    },
    markOut: () => {
      const t = previewStore.currentTime();
      if (seg) { say(setEdge(1, t)); return; }
      if (mark == null) { say('Press I at the start of the new segment first.'); return; }
      if (t == null || t <= mark + MIN_GAP) { say('The out point must come after the in point.'); return; }
      setPendingOut(round2(t)); setNotice(null);
    },
    commit: commitMark,
    seekBy: (by) => previewStore.seekTo(Math.max(0, (previewStore.currentTime() ?? 0) + by)),
    toPlayhead: () => { if (seg) say(setEdge(activeEdge, previewStore.currentTime())); },
    snapChapter: () => {
      if (!seg) return;
      const marks = chapters.map((c) => c.start).filter(Number.isFinite);
      if (!marks.length) { say('This recording has no chapter marks.'); return; }
      const at = seg[activeEdge];
      say(setEdge(activeEdge, marks.reduce((best, m) => (Math.abs(m - at) < Math.abs(best - at) ? m : best), marks[0])));
    },
    nextCut: () => stepCut(1),
    prevCut: () => stepCut(-1),
    remove: () => { if (seg && !readOnly) { if (busy) say(busy); else if (shared) say(shared); else setConfirmDelete(true); } },
    addAtPlayhead: () => addAtPlayhead(),
    split: () => { if (seg) splitAt(seg.id); else say('Pick the segment to split first.'); },
    check: () => { if (seg) markChecked(seg.id); },
    undo: () => { undo(); },
    redo: () => { redo(); },
    escape: () => {
      if (mark != null) { markStore.set(null); setPendingOut(null); return true; }
      if (hand) { setHand(null); setRun([]); return true; }
      return false;
    },
  }, { enabled: !confirmDelete && !confirmReload && grouping == null && !menu && !history });

  const doGroup = () => {
    if (busy) { setGrouping(null); say(busy); return; }
    const next = groupSegments(root, run, grouping.trim());
    setGrouping(null);
    if (next === root) say('Those cannot be grouped: pick a run of segments next to each other in one list. Inside a group, the run must end at its last segment, since a group lists its own segments before its subgroups.');
    else setRoot(next);
  };
  const doUngroup = (gid) => { if (busy) { say(busy); return; } if (shared) { say(shared); return; } const next = ungroup(root, gid); if (next === root) say('That group cannot be lifted: a segment would land after a group.'); else setRoot(next); };
  const doRename = (gid, title) => { if (readOnly) return; setRoot((r) => renameGroup(r, gid, title)); };
  // Deleting a group's last segment takes the group with it (an empty group is not kept).
  const emptied = useMemo(() => {
    if (!seg) return [];
    const out = [];
    const walk = (nodes) => nodes.forEach((n) => {
      if (n.type !== 'group') return;
      const ls = leavesOf(n.children);
      if (ls.length === 1 && ls[0].id === seg.id) out.push(n.title || 'Untitled group');
      walk(n.children);
    });
    walk(root);
    return out;
  }, [root, seg]);
  const doDelete = () => { setConfirmDelete(false); if (busy) { say(busy); return; } setRoot((r) => deleteSegment(r, seg.id)); setHand(null); setRun([]); };

  // Revert and the banner's Reload read the files again; with edits on the page, ask first.
  const reload = () => { if (rec.dirty) setConfirmReload(true); else rec.revert(); };

  const { prev, next } = seg ? neighboursOf(root, seg.id) : { prev: null, next: null };
  const savedOf = (id) => leavesOf(saved).find((l) => l.id === id);
  const neighbours = [prev, next].filter(Boolean).map((n) => {
    const s = savedOf(n.id);
    return { id: n.id, row: n.id, span: [n.start, n.end], saved: s ? [s.start, s.end] : [n.start, n.end], editable: !readOnly, family: 'other', label: n.name };
  });
  const caption = notice || (mark != null
    ? (pendingOut != null ? `New segment ${fineTimecode(mark)}–${fineTimecode(pendingOut)}: Enter adds it, Esc drops it.` : `New segment from ${fineTimecode(mark)}: press O at its end.`)
    : WAVE_TEXT[waveStatus] || null);

  return (
    <div className="cs-page">
      <header className="cs-head">
        <Link to="/admin/content/segments" className="cs-head__back">Content Segments</Link>
        <Text component="h2" fw={700} className="cs-head__title" title={data.title}>{data.title || 'Recording'}</Text>
        {readOnly ? <span className="cs-head__readonly">{`Read only: ${readOnly}`}</span> : null}
        {joined && !readOnly ? <span className="cs-head__note" title="This recording stores only where each piece starts">Start points: each piece ends where the next one begins</span> : null}
        {headError ? <span className="cs-head__error" role="alert">{headError.message}</span> : null}
        <span className="cs-head__spacer" />
        <span className={`cs-head__status${rec.saving ? ' is-saving' : rec.dirty ? ' is-waiting' : ''}`} role="status" aria-live="polite">
          {readOnly ? 'Not editable' : rec.saving ? 'Saving…' : rec.dirty ? (canSaveNow ? 'Saving soon…' : 'Not saved: fix the marked row') : rec.savedAt ? `All changes saved, ${clockOf(rec.savedAt)}` : 'All changes saved'}
        </span>
        <Button size="xs" variant="default" leftSection={<IconArrowBackUp size={16} />} onClick={undo} disabled={Boolean(readOnly) || rec.saving} title="Ctrl+Z">Undo</Button>
        <Button size="xs" variant="default" leftSection={<IconArrowForwardUp size={16} />} onClick={redo} disabled={Boolean(readOnly) || rec.saving || !rec.canRedo} title="Ctrl+Shift+Z">Redo</Button>
        <Button size="xs" variant="default" leftSection={<IconHistory size={16} />} onClick={openHistory}>History</Button>
      </header>
      {rec.conflict?.code === 'changed' ? (
        <div className="cs-banner" role="alert"><span>{CHANGED_TEXT}</span><Button size="compact-xs" variant="default" onClick={reload}>Reload</Button></div>
      ) : null}
      {rec.dropped ? <div className="cs-banner is-error" role="alert">Edits made while saving could not be carried over and were dropped. The page shows what was saved.</div> : null}
      {rec.status === 'error' && rec.error ? <div className="cs-banner is-error" role="alert">{`Could not reload: ${rec.error.message || 'the server did not answer'}. What you see is what was loaded before.`}</div> : null}
      {rec.conflict?.code === 'shared-work' ? <div className="cs-banner" role="alert">{sharedText(rec.conflict.sharedBy)}</div>
        : shared ? <div className="cs-banner" role="note">{shared}</div> : null}
      <div className="cs-top">
        <div className="cs-media">
          {data.contentId ? <SegmentPlayer contentId={data.contentId} /> : <div className="cs-player is-empty">No Plex video is matched to this recording.</div>}
          <div className="cs-transport">
            <Button size="compact-xs" variant="default" onClick={() => previewStore.togglePlay()} rightSection={<Kbd keys="Space" />}>Play / pause</Button>
            <span className="cs-transport__keys">
              <span><Kbd keys="Tab" /> next cut</span>
              <span><Kbd keys={['Shift', 'Tab']} /> previous</span>
              <span><Kbd keys="←" /><Kbd keys="→" /> seek 1 s</span>
            </span>
            <span className="cs-transport__clock" aria-label="Playhead">{clockText}</span>
          </div>
          {seg ? (
            <SegmentFields segment={seg} joined={joined} kinds={data.kinds || []} disabled={Boolean(readOnly)} deleteDisabled={rec.saving || Boolean(shared)} nameRef={nameRef}
              onChange={(f) => setRoot((r) => setFields(r, seg.id, f))} onDelete={() => setConfirmDelete(true)}
              onSetIn={() => say(setEdge(0, previewStore.currentTime()))} onSetOut={() => say(setEdge(1, previewStore.currentTime()))}
              onPlayCut={() => previewStore.playSpan(seg.start, seg.end)}
              onCheck={() => markChecked(seg.id)} onSplit={structureOff ? null : () => splitAt(seg.id)} />
          ) : (
            <div className="cs-cut is-empty">
              <p>Pick a cut in the list, or press <Kbd keys="Tab" /> to take the next one after the playhead.</p>
              <p>To add a missed piece, press <Kbd keys="I" /> where it starts, <Kbd keys="O" /> where it ends, then <Kbd keys="Enter" />.</p>
            </div>
          )}
        </div>
        <div className="cs-side">
          <div className="cs-side__bar">
            <ConfidenceLegend />
            <span className="cs-head__spacer" />
            {run.length > 1 ? <Button size="compact-xs" variant="default" disabled={Boolean(structureOff)} onClick={() => setGrouping('')}>{`Group ${run.length}`}</Button> : null}
            <Button size="compact-xs" variant="default" leftSection={<IconPlus size={14} />} disabled={Boolean(structureOff)} onClick={addAtPlayhead}
              rightSection={<Kbd keys="A" />} title="Splits the segment under the playhead, or fills the gap it is in">Add segment</Button>
          </div>
          <SegmentTree root={root} saved={saved} selected={run} hand={hand} onSelect={(id, o) => select(id, o)} onUngroup={doUngroup} onRename={doRename} error={firstError?.id ? firstError : null} disabled={Boolean(readOnly) || rec.saving} structureDisabled={Boolean(structureOff)}
            gaps={gaps} onAddGap={readOnly ? null : fillGap} onMenu={openMenu} />
        </div>
      </div>
      <SegmentLane root={root} duration={data.duration} chapters={chapters} selectedId={hand} selected={run} onSelect={(id, o) => select(id, o)}
        gaps={gaps} onAddGap={structureOff ? null : fillGap} onMenu={openMenu} />
      <div className="cs-strip">
        {seg && Number.isFinite(seg.start) ? (
          <PeaksContext.Provider value={peaksHook}>
            <RangeEditor key={seg.id} saving={rec.saving} span={[seg.start, endOf(seg)]} saved={savedSeg ? [savedSeg.start, endOf(savedSeg)] : [seg.start, endOf(seg)]} disabled={Boolean(readOnly)} joinedEdges={joined}
              onChange={(s) => setRoot((r) => spanOp(r, seg.id, s))} neighbours={neighbours} onNeighbourChange={(id, s) => setRoot((r) => spanOp(r, id, s))}
              onPick={(id) => select(id, { seek: false })} minGap={MIN_GAP} activeEdge={activeEdge} onActiveEdge={setActiveEdge} onNotice={say} row={{ label: seg.name }} />
          </PeaksContext.Provider>
        ) : <div className="cs-strip__empty">Pick a segment to set its times. With none in hand, I then O marks a new one.</div>}
      </div>
      <div className="cs-caption" aria-live="polite">{caption}</div>
      <ConfirmModal opened={confirmDelete && Boolean(seg)} onClose={() => setConfirmDelete(false)} onConfirm={doDelete} title="Delete segment"
        message={`Delete "${seg?.name || 'New segment'}"${emptied.length ? ` and the group ${emptied.map((t) => `"${t}"`).join(' and ')}, which would be left empty` : ''}? Its span and confidence go with it when you save.`} confirmLabel="Delete segment" />
      <ContextMenu at={menu ? { x: menu.x, y: menu.y } : null} onClose={() => setMenu(null)} items={menuItems()} label="Segment actions" />
      <Modal opened={history != null} onClose={() => setHistory(null)} title="History" size="lg">
        <p className="cs-history__lede">Every save keeps the version it replaced. Restoring one keeps the current version too, so Undo brings it back.</p>
        {history?.loading ? <LoadingState componentId="Editor" regionId="list" placeholder={EditorListShape} label="versions" /> : null}
        {history?.error ? <ErrorState title="The versions did not load" error={history.error} onRetry={openHistory} /> : null}
        {history?.list && !history.list.length ? <EmptyState title="No earlier versions yet" hint="A version is kept each time this recording is saved." /> : null}
        {history?.list?.length ? (
          <ul className="cs-history">
            {history.list.map((v) => (
              <li key={v.id} className="cs-history__row">
                <span className="cs-history__when">{whenOf(v.at)}</span>
                {v.confidence ? <ProportionBar className="cs-history__bar" total={v.segments || 0} parts={[
                  { label: 'checked by ear', value: v.confidence.verified, tone: 'success' }, { label: 'one signal', value: v.confidence.derived, tone: 'info' },
                  { label: 'guessed', value: v.confidence.guessed, tone: 'warning' }, { label: 'not marked', value: v.confidence.other, tone: 'neutral' }]} /> : <span />}
                <span className="cs-history__count">{v.segments == null ? '' : `${v.segments} segments`}</span>
                <Button size="compact-xs" variant="default" disabled={Boolean(readOnly) || rec.saving} onClick={() => restoreVersion(v.id)}>Restore</Button>
              </li>
            ))}
          </ul>
        ) : null}
      </Modal>
      <ConfirmModal opened={confirmReload} onClose={() => setConfirmReload(false)} onConfirm={() => { setConfirmReload(false); rec.revert(); }}
        title="Reload" message="Discard your edits and reload?" confirmLabel="Discard and reload" />
      <ConfirmModal opened={grouping != null} onClose={() => setGrouping(null)} onConfirm={doGroup} title="Group segments" confirmLabel="Group"
        confirmDisabled={!grouping?.trim()} message={`${run.length === 1 ? '1 segment' : `${run.length} segments`} into a new group.`}>
        <TextInput label="Group title" data-autofocus value={grouping ?? ''} onChange={(e) => setGrouping(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && grouping?.trim()) { e.preventDefault(); doGroup(); } }} />
      </ConfirmModal>
    </div>
  );
}

function ContentSegmentsLibraryListShape() {
  return <ListShape count={5} icon="cover" detail trailing className="cs-shelf__list" />;
}

function ContentSegmentsEditorPlotShape() {
  return <PlotShape ratio="16 / 9" />;
}

function EditorListShape() {
  return <ListShape count={4} detail trailing className="cs-history" itemClass="cs-history__row" />;
}
