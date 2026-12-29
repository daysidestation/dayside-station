import { useLayoutEffect, useRef, useState } from 'react';
import { Button, FieldRow, Select } from '@/lib/ui';
import { PrivatePreview } from './ClipPlayer.jsx';
import { wholeClip } from '../portable/activity.mjs';

export function Order({ rows, index, change, name }) {
  function move(offset) {
    const next = [...rows];
    next.splice(index + offset, 0, ...next.splice(index, 1));
    change(next);
  }
  return <nav aria-label={name + ' order'}>
    {index !== 0 && <Button density="compact" variant="plain" onClick={() => move(-1)}>Move up</Button>}
    {index < rows.length - 1 && <Button density="compact" variant="plain" onClick={() => move(1)}>Move down</Button>}
    <Button density="compact" variant="plain" onClick={() => change(rows.filter((_, i) => i !== index))}>Remove {name}</Button>
  </nav>;
}

const withValue = (row, key, value) => {
  const next = { ...row, [key]: value };
  if (value === '') delete next[key];
  return next;
};

export function CueEditor({ activity, onSave, findClips, suggestion, favorites = [] }) {
  const { cues = [] } = activity;
  const setCues = next => onSave({ ...activity, cues: next });
  // Keep search and preview state attached to the cue through reordering.
  const [keys] = useState(() => new WeakMap());
  return <>
    {cues.map((cue, i) => {
      if (!keys.has(cue)) keys.set(cue, crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-'));
      const key = keys.get(cue);
      const put = next => {
        keys.set(next, key);
        setCues(cues.map((row, index) => i === index ? next : row));
      };
      return <div key={key} className="instruct-cue">
        {cue.operation === 'clip' ? <ClipEditor {...{ cue, put, findClips, suggestion }} /> :
        <FieldRow>
          <label>Cue {i + 1}<input className="ds-input" value={cue.args?.text ?? ''}
            onChange={event => put({ ...cue, args: withValue(cue.args ?? {}, 'text', event.target.value) })} /></label>
          <label>Action<Select density="compact" value={cue.operation} onChange={event => put({ ...cue, operation: event.target.value })}>
            <option value="prompt">Prompt</option>
            <option value="demonstrate">Instructor demonstration</option>
            <option value="practice">Practice</option>
          </Select></label>
          <label>Wait for<Select density="compact" value={cue.waitFor ?? 'participant'}
            onChange={event => put({ ...cue, waitFor: event.target.value })}>
            <option value="participant">Participant</option>
            <option value="instructor">Instructor only</option>
            <option value="outcome">Outcome</option>
          </Select></label>
        </FieldRow>}
        <label>Private notes<textarea className="ds-input" maxLength={2000} value={cue.privateNotes ?? ''}
          onChange={event => put(withValue(cue, 'privateNotes', event.target.value))} /></label>
        <div className="instruct-line">
          <label><input type="checkbox" checked={cue.favorite ?? false} onChange={event => put({ ...cue, favorite: event.target.checked })} /> Favorite</label>
          <Order rows={cues} index={i} name="cue" change={setCues} />
        </div>
      </div>;
    })}
    <nav aria-label="Cues">
      <Button density="compact" variant="plain" onClick={() => setCues([...cues, { operation: 'prompt', waitFor: 'participant' }])}>Add cue</Button>
      {findClips && <Button density="compact" variant="secondary" onClick={() => setCues([...cues, {
        operation: 'clip', waitFor: 'instructor', display: 'overlay', args: { start: 0, speed: 1, loop: false, mix: 'muted' },
      }])}>Add clip</Button>}
      {favorites.length > 0 && <Select density="compact" aria-label="Copy favorite cue" value="" onChange={event => {
        const { favorite, ...copy } = favorites[Number(event.target.value)];
        setCues([...cues, structuredClone(copy)]);
      }}>
        <option value="" disabled>Copy favorite cue</option>
        {favorites.map((cue, i) => <option key={i} value={i}>{cue.args?.text || cue.operation}</option>)}
      </Select>}
    </nav>
  </>;
}

function ClipEditor({ cue, put, findClips, suggestion }) {
  const { args } = cue;
  const [query, setQuery] = useState('');
  const [clips, setClips] = useState([]);
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState(false);
  const lookup = useRef();
  useLayoutEffect(() => () => lookup.current?.abort(), []);
  async function search() {
    lookup.current?.abort();
    const { signal } = lookup.current = new AbortController();
    setMessage('Finding clips…');
    try {
      const result = await findClips(query.trim(), signal);
      if (signal.aborted) return;
      setClips(result?.clips ?? []);
      setMessage(!result ? 'Clip access denied.' : result.clips.length ? '' : 'No matching clips.');
    } catch {
      if (!signal.aborted) setMessage('Clip search unavailable.');
    }
  }
  const set = (key, value) => {
    setPreview(false);
    const next = withValue(args, key, value);
    put({ ...cue, args: next, display: wholeClip(next) ? cue.display : 'overlay' });
  };
  const valid = args.resource && Number.isFinite(args.start) && args.start >= 0 && (args.end === undefined || args.end > args.start);
  const selected = args.resource && clips.find(row => row.id === args.resource.id && row.revision === args.resource.revision);
  return <>
    <FieldRow>
      <label>Clip filename<input className="ds-input" value={query} placeholder="boats.webm"
        onChange={event => { lookup.current?.abort(); setQuery(event.target.value); setClips([]); setMessage(''); }} /></label>
      <Button density="compact" variant="secondary" disabled={!query.trim()} onClick={search}>Find clips</Button>
    </FieldRow>
    {message && <span role="status">{message}</span>}
    <label>Clip<Select density="compact" value={selected ? args.resource.id : ''} onChange={event => {
      const { id, revision, title } = clips.find(row => row.id === event.target.value);
      setPreview(false);
      put({ ...cue, args: { ...args, resource: { id, revision }, text: title.slice(0, 500) } });
    }}>
      <option value="" disabled>{args.resource?.id.slice('files:video/clips/'.length) ?? 'Choose a clip'}</option>
      {clips.map(({ id, revision, title, duration }) => <option key={id} value={id}>{title}{duration && ' · ' + duration + ' s'}
        {id === args.resource?.id && revision !== args.resource.revision && ' · newer revision'}</option>)}
    </Select></label>
    {selected && suggestion && <span role="status">
      {suggestion(selected)}{selected.captureDisabled && ' · Capture disabled by library policy'}
    </span>}
    <FieldRow>
      <label>In (seconds)<input className="ds-input" type="number" min="0" step="0.1" value={args.start ?? ''}
        onChange={event => set('start', event.target.value && Number(event.target.value))} /></label>
      <label>Out (seconds)<input className="ds-input" type="number" min="0" step="0.1" placeholder="End" value={args.end ?? ''}
        onChange={event => set('end', event.target.value && Number(event.target.value))} /></label>
      <label>Speed<Select density="compact" value={args.speed} onChange={event => set('speed', Number(event.target.value))}>
        {[0.5, 0.75, 1, 1.25, 1.5, 2].map(rate => <option key={rate} value={rate}>{rate}×</option>)}
      </Select></label>
    </FieldRow>
    <FieldRow>
      <label>Audio<Select density="compact" value={args.mix} onChange={event => set('mix', event.target.value)}>
        <option value="muted">Muted</option><option value="quiet">Quiet</option><option value="original">Original</option>
      </Select></label>
      <label>Display<Select density="compact" value={cue.display} onChange={event => put({ ...cue, display: event.target.value })}>
        <option value="overlay">In-app overlay</option><option value="screen" disabled={!wholeClip(args)}>Second screen</option>
      </Select></label>
      <label><input type="checkbox" checked={args.loop} onChange={event => set('loop', event.target.checked)} />Repeat clip</label>
    </FieldRow>
    {!wholeClip(args) && <span>Second screens play the full clip once at normal speed with original audio.</span>}
    <Button density="compact" variant="secondary" disabled={!valid} onClick={() => setPreview(!preview)}>
      {preview ? 'Close preview' : 'Preview privately'}
    </Button>
    {preview && <PrivatePreview {...{ args, findClips }} />}
  </>;
}
