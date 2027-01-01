import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button, ConfirmModal, EmptyState, FieldRow, Select, useKeyedSubmission } from '@/lib/ui';
import { ReadingPosition, SchoolRead } from './SchoolRead.jsx';
import { LibraryShape } from './shapes.jsx';
import { useRouteLeaveGuard } from '@/lib/RouteLeaveGuard.jsx';
import { instructLocation, teacherLink } from './teacherLocation.js';
import { CueEditor, Order } from './CueEditor.jsx';
import { Status } from './Progress.jsx';

const newId = () => crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-');
const activity = () => ({ slotId: newId(), provider: 'instruct.prompt', config: {}, progression: 'completion' });
const lesson = () => ({ id: newId(), title: '', activities: [activity()] });
const plans = draft => draft.plans ?? [draft];
const replace = (rows, index, item) => rows.map((row, i) => i === index ? item : row);
const optional = (row, key, value) => {
  const next = { ...row };
  if (value) next[key] = value;
  else delete next[key];
  return next;
};
// One spelling of a definition for comparison: sorted keys, no empty slots,
// and no stored revision stamps. Publishing strips a cue's Favorite mark.
function canonical(value, published = false, top = true) {
  if (Array.isArray(value)) return value.map(item => canonical(item, published, false));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort()
    .filter(key => value[key] != null && !(published && key === 'favorite') && !(key === 'revision' && (top || 'activities' in value)))
    .map(key => [key, canonical(value[key], published, key === 'plans' ? true : false)]));
}
const same = (a, b, published) => Boolean(a && b)
  && JSON.stringify(canonical(a, published)) === JSON.stringify(canonical(b, published));

const materialIndex = (materials, ref) => materials.findIndex(item =>
  item.id === ref?.id && item.owner === ref.owner && item.revision === ref.revision);

export function Library({ api }) {
  const location = useLocation();
  const query = new URLSearchParams(location.search);
  const id = query.get('libraryId');
  // The first save drops the creation flag from the URL. Keep this editor
  // mounted until its libraryId changes, including while the index is stale.
  const [kind] = useState(() => query.get('libraryNew'));
  const load = useCallback(async signal => {
    const result = await api.library(signal);
    if (result === null) return null;
    if (!Array.isArray(result?.programs) || !Array.isArray(result.materials)) throw new Error('Library unavailable');
    return result;
  }, [api]);
  return <SchoolRead componentId="Library" regionId="Library" load={load} label="Library" placeholder={LibraryShape}>{({ programs, materials }, deny) => {
    const row = programs.find(item => item.id === id);
    const target = (libraryId, libraryNew) => instructLocation(location, { libraryId, libraryNew });
    return <ReadingPosition>
      <header>
        <h2 tabIndex={-1}>Library</h2>
        <Link to={instructLocation(location, { view: 'schedule', libraryId: null, libraryNew: null })} state={location.state}>Schedule</Link>
        {id ? <Link to={target()} state={location.state}>All lessons and programs</Link>
          : <nav aria-label="Create">
            <Link to={target(newId(), 'lesson')} state={location.state}>New lesson</Link>
            <Link to={target(newId(), 'program')} state={location.state}>New program</Link>
          </nav>}
        <Link state={location.state} to={teacherLink(location, { section: 'curriculum' })}>School syllabi</Link>
      </header>
      {!id ? programs.length === 0 ? <EmptyState title="No lessons or programs yet" hint="Create a standalone lesson or plan a series." />
        : <ul>{programs.map(item => <li className="instruct-line" key={item.id}>
          <Link to={target(item.id)} state={location.state}>{item.draft.title}</Link>
          <span>{item.draft.plans ? item.draft.plans.length + (item.draft.plans.length === 1 ? ' lesson' : ' lessons') : 'Standalone lesson'}</span>
          <Status state={item.adoptedRevision && !item.retired ? 'complete' : undefined}>
            {item.retired ? 'Retired' : item.adoptedRevision ? 'Using revision ' + item.adoptedRevision
              : item.versions.length ? 'Published · awaiting adoption' : 'Draft'}
          </Status>
        </li>)}</ul>
        : row || ['lesson', 'program'].includes(kind)
          ? <Editor {...{ api, id, row, kind, materials, programs, deny }} />
          : <EmptyState title="Lesson or program unavailable" />}
    </ReadingPosition>;
  }}</SchoolRead>;
}

function Editor({ api, id, row, kind, materials, programs, deny }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [saved, setSaved] = useState(row?.draft);
  const [draft, setDraft] = useState(() => row?.draft ?? (kind === 'program'
    ? { id, title: '', pacing: 'weekly', plans: [lesson()] } : { ...lesson(), id }));
  const [revision, setRevision] = useState(row?.revision ?? 0);
  const [versions, setVersions] = useState(row?.versions ?? []);
  const [adopted, setAdopted] = useState(row?.adoptedRevision);
  const [retired, setRetired] = useState(row?.retired);
  const [retiring, setRetiring] = useState(false);
  const [mode, setMode] = useState('independent');
  const [version, setVersion] = useState(row?.retired ? row.versions.length : 0);
  const [preview, setPreview] = useState(null);
  const [feedback, setFeedback] = useState({});
  // The copy on the server differs from anything this editor sent.
  const [conflict, setConflict] = useState(null);
  const [released, release] = useState(false);
  const [opened] = useState(draft);
  const sent = useRef(null);
  const { run, pending } = useKeyedSubmission();
  const active = useRef(null);
  useLayoutEffect(() => () => active.current?.abort(), []);
  const busy = pending.size > 0;
  const dirty = !retired && !same(draft, saved ?? opened);
  const { leaving, stay } = useRouteLeaveGuard(dirty && !released);
  useEffect(() => {
    if (!dirty) return;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const favorites = [...programs.filter(item => item.id !== id).map(item => item.draft), saved]
    .filter(Boolean).flatMap(plans).flatMap(plan =>
    plan.activities.flatMap(item => (item.cues ?? []).filter(cue => cue.favorite)));
  const source = version ? versions[version - 1] : draft;
  const change = next => { setDraft(next); setFeedback({}); setPreview(null); release(false); };

  const follow = row => { setRevision(row.revision); setVersions(row.versions); setAdopted(row.adoptedRevision); };
  const published = count => 'Published revision ' + count + '. Existing work stays on its pinned revision.';

  // `at` is what this attempt believes the server holds.
  async function attempt(operation, at, signal, retried = false) {
    const ref = { id, revision: version };
    const input = operation === 'preview' ? { ...(version ? { ref } : { draft: at.draft }), mode }
      : { expectedRevision: at.revision, ...(operation === 'adopt' ? { ref } : operation === 'retire' ? { id } : { draft: at.draft }) };
    if (operation === 'draft' || operation === 'publish') sent.current = at.draft;
    const result = await api.libraryAction(operation, input, signal);
    if (signal.aborted) return;
    if (result === null) return deny();
    if (result.error) {
      if (result.status === 409 && operation !== 'preview' && !retried) return reconcile(operation, at, signal, result.error);
      return setFeedback({ error: result.error });
    }
    if (operation === 'preview') {
      if (!Array.isArray(result.plans)) throw new Error('Preview unavailable');
      setPreview(result.plans);
      return;
    }
    if (result.id !== id || result.revision !== at.revision + 1) throw new Error('Unexpected receipt');
    if (operation === 'publish') {
      const next = result.programRef;
      if (next?.id !== id || next.revision !== at.versions.length + 1) throw new Error('Unexpected publication');
      setVersions([...at.versions, at.draft]);
      setVersion(next.revision);
      setFeedback({ message: published(next.revision) });
    } else if (operation === 'adopt') {
      setAdopted(version);
      setFeedback({ message: 'Revision ' + version + ' adopted for new work.' });
    } else if (operation === 'retire') {
      setDraft(saved);
      setPreview(null);
      setRetired(true);
      setFeedback({ message: 'Retired. Previous revisions are preserved.' });
    } else setFeedback({ message: 'Draft saved.' });
    if (operation === 'draft' || operation === 'publish') setSaved(at.draft);
    setRevision(result.revision);
    if (!at.revision) navigate(instructLocation(location, { libraryNew: null }), { state: location.state, replace: true });
  }

  // The server refused our revision. Read what it holds. When that is this
  // editor's own work (a lost reply) or its unchanged starting point, follow
  // the revision and carry on. Otherwise the user decides.
  async function reconcile(operation, at, signal, message) {
    const current = await api.library(signal);
    if (signal.aborted) return;
    if (current === null) return deny();
    const row = current?.programs?.find(item => item.id === id);
    if (!row || row.revision === at.revision) return setFeedback({ error: message });
    if (row.retired) {
      return setFeedback({ error: 'This was retired somewhere else, so it can no longer be saved. Your edits are still on screen.' });
    }
    if (![sent.current, saved, at.draft].some(mine => same(row.draft, mine))) return setConflict({ row });
    follow(row);
    if (same(row.draft, at.draft)) {
      setSaved(at.draft);
      if (operation === 'draft') return setFeedback({ message: 'Draft saved.' });
      if (operation === 'publish' && row.versions.length > at.versions.length && same(row.versions.at(-1), at.draft, true)) {
        setVersion(row.versions.length);
        return setFeedback({ message: published(row.versions.length) });
      }
    }
    return attempt(operation, { ...at, revision: row.revision, versions: row.versions }, signal, true);
  }

  const submit = (operation, at = { revision, versions, draft }) => run('library', async () => {
    setFeedback({});
    const controller = new AbortController();
    active.current = controller;
    try {
      await attempt(operation, at, controller.signal);
    } catch {
      if (!controller.signal.aborted) setFeedback({ error: 'The Library did not answer, so this may not have gone through. Your edits are still here. Try again.' });
    } finally {
      setRetiring(false);
    }
  });

  function keepMine() {
    const { row } = conflict;
    follow(row);
    setConflict(null);
    return submit('draft', { revision: row.revision, versions: row.versions, draft });
  }
  function loadNewer() {
    const { row } = conflict;
    follow(row);
    setRetired(row.retired);
    setDraft(row.draft);
    setSaved(row.draft);
    setPreview(null);
    setVersion(0);
    sent.current = null;
    setConflict(null);
    setFeedback({ message: 'Loaded the newer version.' });
  }

  return <div className="instruct-library">
    <fieldset disabled={busy}>
      <div className="instruct-line">
        <h3>{retired ? 'Retired' : draft.plans ? 'Program' : 'Standalone lesson'}</h3>
        {revision > 0 && !retired && <Button density="compact" variant="plain" onClick={() => setRetiring(true)}>Retire</Button>}
      </div>
      <FieldRow>
        <label>Revision<Select density="compact" value={version} onChange={event => {
          setVersion(Number(event.target.value)); setPreview(null); setFeedback({});
        }}>
          <option value={0}>Draft</option>
          {versions.map((_, i) => <option key={i} value={i + 1}>Revision {i + 1}{adopted === i + 1 ? ' · adopted' : ''}</option>)}
        </Select></label>
        <label>Preview mode<Select density="compact" value={mode} onChange={event => { setMode(event.target.value); setPreview(null); }}>
          <option value="independent">Independent</option>
          <option value="supervised">Supervised</option>
          <option value="instructor-led">Instructor-led</option>
        </Select></label>
      </FieldRow>
      {preview ? <Preview providers={api.activities} value={source} lessons={preview} materials={materials} adopted={versions[adopted - 1]} />
        : version || retired ? <strong>{source.title}</strong>
        : <Definition findClips={api.findClips} providers={api.activities} value={draft} onChange={change} materials={materials} favorites={favorites} />}
      <nav aria-label="Lesson actions">
        {preview ? <Button density="compact" variant="secondary" onClick={() => { setVersion(0); setPreview(null); setFeedback({}); }}>
          {retired ? 'Close preview' : 'Edit draft'}
        </Button> : <Button density="compact" onClick={() => submit('preview')}>Preview</Button>}
        {!retired && !version && <>
          <Button density="compact" variant="secondary" onClick={() => submit('draft')}>Save draft</Button>
          {preview && <Button density="compact" onClick={() => submit('publish')}>Publish</Button>}
        </>}
        {!retired && version > 0 && preview && adopted !== version &&
          <Button density="compact" onClick={() => submit('adopt')}>Adopt for new work</Button>}
      </nav>
    </fieldset>
    <p role="status">{busy ? 'Working…' : feedback.message}</p>
    {feedback.error && <p role="alert">{feedback.error}</p>}
    {conflict && <div role="alert">
      <p>This {draft.plans ? 'program' : 'lesson'} was changed somewhere else after you opened it. Your edits are still here and are not saved yet.</p>
      <nav aria-label="Choose a version">
        <Button density="compact" disabled={busy} onClick={keepMine}>Keep my edits</Button>
        <Button density="compact" variant="secondary" disabled={busy} onClick={loadNewer}>Load the newer version</Button>
      </nav>
    </div>}
    <ConfirmModal opened={Boolean(leaving) && dirty && !released} title="Leave without saving?"
      message="Your edits to this lesson are not saved. Leaving now discards them."
      confirmLabel="Leave and discard" cancelLabel="Keep editing" onConfirm={() => release(true)} onClose={stay} />
    <ConfirmModal opened={retiring} title="Retire this item?" message="This stops new use and preserves published revisions. Unsaved edits will be lost."
      confirmLabel="Retire" onConfirm={() => submit('retire')} onClose={() => setRetiring(false)} loading={busy} />
  </div>;
}

function Definition({ findClips, providers, value, onChange, materials, favorites }) {
  const setPlans = next => onChange({ ...value, plans: next });
  return <>
    <label>Title<input className="ds-input" value={value.title} onChange={event => onChange({ ...value, title: event.target.value })} /></label>
    <label>Goals, one per line<textarea className="ds-input" value={value.goals?.join('\n') ?? ''}
      onChange={event => onChange({ ...value, goals: event.target.value ? event.target.value.split('\n') : [] })} /></label>
    {value.plans && <label>Pacing<Select density="compact" value={value.pacing ?? 'self-paced'}
      onChange={event => onChange({ ...value, pacing: event.target.value })}>
      <option value="self-paced">Self-paced</option><option value="daily">Daily</option><option value="weekly">Weekly</option>
    </Select></label>}
    {plans(value).map((plan, i) => {
      const update = fields => onChange(value.plans ? { ...value, plans: replace(value.plans, i, { ...plan, ...fields }) } : { ...plan, ...fields });
      const setActivities = activities => update({ activities });
      return <section key={plan.id}>
        {value.plans && <>
          <div className="instruct-line"><h3>Lesson {i + 1}</h3>
            <Order rows={value.plans} index={i} name="lesson" change={setPlans} />
          </div>
          <label>Lesson title<input className="ds-input" value={plan.title} onChange={event => update({ title: event.target.value })} /></label>
          {plan.prerequisites?.filter(id => !value.plans.slice(0, i).some(prior => prior.id === id)).map(id =>
            <div className="instruct-line" key={id}>
              <span role="alert">A prerequisite was removed or moved later.</span>
              <Button density="compact" variant="secondary" onClick={() => update({
                prerequisites: plan.prerequisites.filter(prior => prior !== id),
              })}>Remove prerequisite</Button>
            </div>)}
          {value.plans.slice(0, i).map(prior => <label className="instruct-line" key={prior.id}>
            <input type="checkbox" checked={plan.prerequisites?.includes(prior.id) ?? false}
              onChange={event => update({ prerequisites: event.target.checked
                ? [...plan.prerequisites ?? [], prior.id] : plan.prerequisites.filter(id => id !== prior.id) })} />
            Requires {prior.title || 'previous lesson'}
          </label>)}
        </>}
        {plan.activities.map((item, index) => <div key={item.slotId} className="instruct-activity">
          <div className="instruct-line"><strong>Activity {index + 1}</strong>
            <Order rows={plan.activities} index={index} name="activity" change={setActivities} />
          </div>
          <Activity {...{ providers, item, materials, favorites, findClips }} update={next => setActivities(replace(plan.activities, index, next))} />
        </div>)}
        <Button density="compact" variant="secondary" onClick={() => setActivities([...plan.activities, activity()])}>Add activity</Button>
      </section>;
    })}
    {value.plans && <Button density="compact" variant="secondary" onClick={() => setPlans([...value.plans, lesson()])}>Add lesson</Button>}
  </>;
}

function NativeEditor({ provider, config, change }) {
  return <Suspense fallback={<p role="status">Loading material…</p>}>
    <provider.Editor initial={provider.initial} library={provider.library} material={config.material}
      change={material => change(optional(config, 'material', material))} />
  </Suspense>;
}

function Activity({ providers, item, materials, favorites, findClips, update }) {
  const native = providers?.get(item.provider);
  const editors = [...(providers ?? [])].filter(([, provider]) => provider.Editor);
  const { config } = item;
  const setConfig = (key, value) => update({ ...item, config: optional(config, key, value) });
  const selected = materialIndex(materials, config.material);
  return <>
    <FieldRow>
      <label>Section<input className="ds-input" value={item.section ?? ''} onChange={event => update(optional(item, 'section', event.target.value))} /></label>
      <label>Material<Select density="compact" value={native?.Editor ? item.provider : config.material ? selected : ''}
        onChange={event => {
          const chosen = providers?.get(event.target.value);
          if (chosen?.Editor) return update({ ...item, provider: event.target.value, progression: chosen.progression ?? 'instructor',
            config: optional(config, 'material', chosen.initial()), alternatives: [] });
          if (!event.target.value) return update({ ...item, provider: 'instruct.prompt', config: optional(config, 'material', null),
            alternatives: item.alternatives?.map(choice => optional(choice, 'material', null)) });
          const { owner, id, revision } = materials[Number(event.target.value)];
          update({ ...item, provider: 'school.lesson', ...(native?.Editor && { alternatives: [] }), config: { ...config, material: { owner, id, revision } } });
        }}>
        <option value="">Instructions only</option>
        {editors.map(([id, provider]) => <option key={id} value={id}>{provider.label}</option>)}
        {!native?.Editor && config.material && selected < 0 && <option value="-1" disabled>Unavailable · replace material</option>}
        {materials.map((row, i) => <option key={row.id} value={i}>{row.title}</option>)}
      </Select></label>
    </FieldRow>
    {native?.Editor && <NativeEditor key={item.provider} provider={native} config={config} change={next => update({ ...item, config: next })} />}
    <label>Instructions<textarea className="ds-input" value={config.instructions ?? ''}
      onChange={event => setConfig('instructions', event.target.value)} /></label>
    <FieldRow>
      <label>Tempo (bpm)<input className="ds-input" type="number" min={20} max={400} value={config.tempo ?? ''}
        onChange={event => setConfig('tempo', event.target.value && Number(event.target.value))} /></label>
      <label>Advance on<Select density="compact" value={item.progression ?? 'completion'} onChange={event => update({ ...item, progression: event.target.value })}>
        {['completion', 'attendance', 'mastery', 'instructor', 'calendar'].map(key => <option key={key}>{key}</option>)}
      </Select></label>
      <label>Attempts before review<Select density="compact" value={item.retry?.maxAttempts ?? ''}
        onChange={event => update(optional(item, 'retry', event.target.value && { maxAttempts: Number(event.target.value), fallback: 'review' }))}>
        <option value="">Manual only</option>
        {Array.from({ length: 10 }, (_, i) => <option key={i}>{i + 1}</option>)}
      </Select></label>
    </FieldRow>
    <Selection {...{ native, item, materials, update }} />
    <CueEditor suggestion={native?.suggestion} activity={item} onSave={update} {...{ favorites, findClips }} />
  </>;
}

function Selection({ native, item, materials, update }) {
  const { alternatives = [], selection = 'repeat', fallback = 'request' } = item;
  const setOptions = next => update({ ...item, alternatives: next });
  // Local editor state follows the choice through moves, even while its
  // material is temporarily cleared for editing. Keep IDs out of the draft.
  const [editorKeys] = useState(() => new WeakMap());
  return <>
    <FieldRow>
      <label>Selection<Select density="compact" value={selection} onChange={event => {
        const next = event.target.value;
        update(optional({ ...item, selection: next }, 'fallback', next === 'pick' && fallback));
      }}>
        <option value="repeat">Repeat</option><option value="next">Next in order</option>
        <option value="rotate">Rotate</option><option value="pick">Pick</option>
      </Select></label>
      {selection === 'pick' && <label>Without a pick<Select density="compact" value={fallback}
        onChange={event => update({ ...item, fallback: event.target.value })}>
        <option value="request">Request input</option><option value="hold">Hold previous</option><option value="omit">Omit</option>
      </Select></label>}
    </FieldRow>
    <p>The activity above is choice 1. Additional choices use the same activity provider.</p>
    {alternatives.map((config, i) => {
      if (!editorKeys.has(config)) editorKeys.set(config, newId());
      const key = editorKeys.get(config);
      const set = next => {
        editorKeys.set(next, key);
        setOptions(replace(alternatives, i, next));
      };
      const index = materialIndex(materials, config.material);
      return <div key={key}>
        <div className="instruct-line">
          <strong>Choice {i + 2}</strong>
          <Order rows={alternatives} index={i} change={setOptions} name="choice" />
        </div>
        {native?.Editor ? <NativeEditor provider={native} config={config} change={set} /> : item.config.material && <label>Choice {i + 2} material<Select density="compact" value={index}
          onChange={event => {
            const { owner, id, revision } = materials[Number(event.target.value)];
            set({ ...config, material: { owner, id, revision } });
          }}>
          <option value={-1} disabled>Choose a published lesson</option>
          {materials.map((row, n) => <option key={row.id} value={n}>{row.title}</option>)}
        </Select></label>}
        <label>Choice {i + 2} instructions<textarea className="ds-input" value={config.instructions ?? ''}
          onChange={event => set(optional(config, 'instructions', event.target.value))} /></label>
        <label>Choice {i + 2} tempo (bpm)<input className="ds-input" type="number" min={20} max={400} value={config.tempo ?? ''}
          onChange={event => set(optional(config, 'tempo', event.target.value && Number(event.target.value)))} /></label>
      </div>;
    })}
    <Button density="compact" variant="secondary" onClick={() => setOptions([...alternatives, {}])}>Add choice</Button>
  </>;
}

// Compare stable slot identities. A lesson or activity that only changed
// place counts as moved: one count for each item the author dragged, found as
// the fewest items that must move to turn the old order into the new one.
// Publishing strips a cue's Favorite mark, so that never counts as a change.
function displaced(before, after) {
  const kept = after.filter(key => before.includes(key));
  const rank = new Map(before.filter(key => kept.includes(key)).map((key, order) => [key, order]));
  const runs = [];
  for (const key of kept) {
    const order = rank.get(key);
    const at = runs.findIndex(last => last > order);
    if (at < 0) runs.push(order);
    else runs[at] = order;
  }
  return kept.length - runs.length;
}

export function summarizeChanges(prior, next) {
  const index = value => new Map(plans(value).flatMap(plan => plan.activities.map(activity =>
    [plan.id + '/' + activity.slotId, JSON.stringify(canonical(activity, true))])));
  const before = index(prior);
  const after = index(next);
  const lessons = value => plans(value).map(plan => plan.id);
  const slots = plan => plan.activities.map(activity => activity.slotId);
  const moved = displaced(lessons(prior), lessons(next)) + plans(next).reduce((sum, plan) => {
    const earlier = plans(prior).find(item => item.id === plan.id);
    return sum + (earlier ? displaced(slots(earlier), slots(plan)) : 0);
  }, 0);
  return {
    added: [...after.keys()].filter(key => !before.has(key)).length,
    changed: [...after.keys()].filter(key => before.has(key) && before.get(key) !== after.get(key)).length,
    moved,
    removed: [...before.keys()].filter(key => !after.has(key)).length,
  };
}

function Changes({ prior, next }) {
  const { added, changed, moved, removed } = summarizeChanges(prior, next);
  return <p>Compared with the adopted activities · {added} added · {changed} changed · {moved} moved · {removed} removed</p>;
}

function Preview({ providers, value, lessons, materials, adopted }) {
  return <section aria-label="Preview">
    <h3>{value.title}</h3>
    {adopted && value !== adopted && <Changes prior={adopted} next={value} />}
    {value.pacing && <p>{value.pacing}</p>}
    {value.goals?.map((goal, i) => <p key={i}>{goal}</p>)}
    {lessons.map(plan => <section key={plan.id}>
      {value.plans && <strong>{plan.title}</strong>}
      {plan.prerequisites?.map(id => <p key={id}>Requires {lessons.find(item => item.id === id)?.title}</p>)}
      <ol>{plan.activities.map(item => <li key={item.slotId}>
        <strong>{item.section} {providers?.get(item.provider)?.describe?.(item.config.material) ?? materials[materialIndex(materials, item.config.material)]?.title}</strong>
        <p>{item.config.instructions} {item.config.tempo && item.config.tempo + ' bpm'}</p>
        {item.alternatives?.map((choice, index) => <p key={index}>Choice {index + 2} · {providers?.get(item.provider)?.describe?.(choice.material) ?? materials[materialIndex(materials, choice.material)]?.title} {choice.instructions} {choice.tempo && choice.tempo + ' bpm'}</p>)}
        {item.cues?.map((cue, i) => <p key={i}>{cue.args?.text || cue.operation}{cue.waitFor && ' · ' + cue.waitFor}</p>)}
        <p>Advance on {item.progression ?? 'completion'}{item.retry && ' · Review after ' + item.retry.maxAttempts + ' attempts'}</p>
      </li>)}</ol>
    </section>)}
  </section>;
}
