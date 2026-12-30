import { Button, Select } from '@/lib/ui';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { IconCheck, IconChevronLeft, IconChevronRight, IconPlayerPlay, IconX } from '@tabler/icons-react';
import { DaysideAPI, DaysideMediaPath } from '@/lib/api.mjs';
import { useApiResource } from '@/lib/hooks/useApiResource.js';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { formatDate } from '../../lib/format.js';
import './Log.scss';

const MODES = ['Recent', 'Favorites', 'Videos', 'Albums', 'People', 'Tags'];
const PLAYLIST_LIMIT = 1000;
const CONTAINER = /^immich:(person|album|tag):[\w-]+$/;
const ASSET = /^immich:[\w-]+$/;
const dateOf = photo => (photo.metadata?.localDateTime || photo.metadata?.capturedAt || '').slice(0, 10);
const video = item => (item.metadata?.type || item.mediaType) === 'video';

function media(item, full = false) {
  const id = item.id.slice('immich:'.length);
  if (CONTAINER.test(item.id)) {
    const path = item.thumbnail;
    if (!/^\/api\/v1\/proxy\/immich\/(?:api\/)?(?:people|assets)\/[\w-]+\/thumbnail(?:\?size=\w+)?$/.test(path)) return null;
    return DaysideMediaPath(path);
  }
  const suffix = !full ? 'thumbnail' : video(item) ? 'video/playback' : 'thumbnail?size=preview';
  return DaysideMediaPath('/api/v1/proxy/immich/assets/' + id + '/' + suffix);
}

function resourcePath(mode, container, terms, date) {
  if (mode === 'Selection') return null;
  if (container) return '/api/v1/list/immich/' + encodeURIComponent(container.id.slice('immich:'.length));
  if (mode === 'Albums') return '/api/v1/list/immich';
  if (mode === 'People' || mode === 'Tags') return '/api/v1/content/query/list?source=immich&from=' + mode.toLowerCase();
  const params = new URLSearchParams({ source: 'immich', withExif: '1', withPeople: '1' });
  if (mode === 'Favorites') params.set('favorites', 'true');
  if (mode === 'Videos') params.set('mediaType', 'video');
  if (date) params.set('time', date);
  if (terms) params.set('text', terms);
  else params.set('sort', 'date');
  return '/api/v1/content/query/search?' + params;
}

function Viewer({ assets, initial, selected, toggle, close }) {
  const dialog = useRef(null);
  const [index, setIndex] = useState(initial);
  const { enabled } = useLifeFeatures();
  const current = assets[index];
  const [playing, setPlaying] = useState(false);
  const next = direction => setIndex((index + direction + assets.length) % assets.length);
  useEffect(() => {
    dialog.current.showModal();
    const node = dialog.current;
    return () => node.close();
  }, []);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setIndex(i => (i + 1) % assets.length), 5000);
    return () => clearInterval(timer);
  }, [playing, assets.length]);

  const date = dateOf(current);
  const { location, people = [], exif = {} } = current.metadata ?? {};
  return (
    <dialog className="life-photo-viewer" ref={dialog} aria-label="Photo viewer" onCancel={close}
      onKeyDown={event => {
        if (event.target.tagName === 'VIDEO') return;
        if (event.key === 'ArrowLeft') next(-1);
        if (event.key === 'ArrowRight') next(1);
      }}>
      <div className="life-photo-stage">
        <div className="life-log-tools">
          <span aria-live="polite">{index + 1} of {assets.length}</span>
          {assets.length > 1 && <Button bare onClick={() => setPlaying(!playing)}>{playing ? 'Pause' : 'Slideshow'}</Button>}
          <Button bare onClick={() => toggle(current)} aria-pressed={selected.has(current.id)}
            disabled={selected.size >= PLAYLIST_LIMIT && !selected.has(current.id)}>
            {selected.has(current.id) ? 'Remove pick' : 'Select'}
          </Button>
          <Button bare aria-label="Close viewer" onClick={close}><IconX /></Button>
        </div>
        <div className="life-photo-frame">
          {assets.length > 1 && <Button bare aria-label="Previous photo" onClick={() => next(-1)}><IconChevronLeft /></Button>}
          {video(current)
            ? <video key={current.id} src={media(current, true)} poster={media(current)} controls playsInline onPlay={() => setPlaying(false)} />
            : <img key={current.id} src={media(current, true)} alt={current.title} />}
          {assets.length > 1 && <Button bare aria-label="Next photo" onClick={() => next(1)}><IconChevronRight /></Button>}
        </div>
        <div className="life-photo-caption">
          {formatDate(date) && enabled('timeline') ? <Link to={'/life/log/' + date}>Open {formatDate(date)}</Link> : formatDate(date)}
          <strong>{[location, ...people.map(p => p.name)].filter(Boolean).join(' · ')}</strong>
          <span>{[current.title, exif?.model, exif?.lensModel].filter(Boolean).join(' · ')}</span>
        </div>
      </div>
    </dialog>
  );
}

function SaveSelection({ items }) {
  const [title, setTitle] = useState('');
  const [state, setState] = useState(null);
  const refs = items.map(item => ({ id: item.id, title: item.title }));
  async function save(event) {
    event.preventDefault();
    if (state === 'busy' || !title.trim()) return;
    setState('busy');
    try {
      const result = await DaysideAPI('/api/v1/media/household/playlists', { title: title.trim(), items: refs }, 'POST');
      setState(result.ok ? 'saved' : 'error');
    } catch {
      setState('error');
    }
  }

  function download() {
    const blob = new Blob([JSON.stringify(refs, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'photo-selection.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  return (
    <div className="life-log-tools life-photo-save">
      <Button bare className="life-action" onClick={download}>Download list</Button>
      <details>
        <summary>Share a playlist</summary>
        <form onSubmit={save}>
          <p>Everyone in your household will see the playlist. Immich albums stay unchanged.</p>
          <div className="life-log-tools">
            <input required aria-label="Playlist title" maxLength={80} value={title} placeholder="Playlist title"
              onChange={event => { setTitle(event.target.value); setState(null); }} disabled={state === 'busy'} />
            <Button bare type="submit" className="life-primary" disabled={!title.trim() || state === 'busy' || state === 'saved'}>Save to household</Button>
          </div>
          {state === 'saved' && <p role="status">Playlist saved for the household.</p>}
          {state === 'error' && <p role="alert">Could not confirm the save. Check your household playlists before retrying.</p>}
        </form>
      </details>
    </div>
  );
}

export function PhotoLibrary() {
  const { state } = useLocation();
  const [date, setDate] = useState(() => formatDate(state?.date) ? state.date : '');
  const [terms, setTerms] = useState('');
  const [mode, setMode] = useState('Recent');
  const [container, setContainer] = useState(null);
  const [limit, setLimit] = useState(48);
  const [picks, setPicks] = useState([]);
  const [view, setView] = useState(null);
  const path = resourcePath(mode, container, terms, date);
  const { data, loading, error, reload } = useApiResource(path, { label: 'photos', dedupe: false });
  const items = mode === 'Selection' ? picks : (data?.items ?? [])
    .filter(item => (ASSET.test(item.id) || CONTAINER.test(item.id)) && !item.metadata?.isHidden);
  const selected = new Set(picks.map(item => item.id));
  const toggle = item => setPicks(current => current.some(p => p.id === item.id)
    ? current.filter(p => p.id !== item.id) : [...current, item]);
  const hasSearch = !container && ['Recent', 'Favorites', 'Videos'].includes(mode);

  function change(nextMode) {
    setMode(nextMode);
    setContainer(null);
    setDate('');
    setTerms('');
    setLimit(48);
  }

  return (
    <section className="life-log">
      <div className="life-log-tools">
        <h2>Photos</h2>
        <Select density="compact" aria-label="Photo collection" value={mode} onChange={event => change(event.target.value)}>
          {MODES.map(name => <option key={name}>{name}</option>)}
          <option value="Selection">Selection ({picks.length})</option>
        </Select>
        {hasSearch && (
          <form className="life-log-tools" onSubmit={event => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            setTerms(fields.get('terms').trim());
            setDate(fields.get('date'));
            setLimit(48);
          }} key={mode + date + terms}>
            <input type="search" name="terms" defaultValue={terms} placeholder="Album, person or file" aria-label="Search Immich" />
            <input type="date" name="date" defaultValue={date} aria-label="Photo date" />
            <Button bare type="submit" className="life-action">Find</Button>
            {(terms || date) && <Button bare className="life-action" type="button" onClick={() => change(mode)}>Clear</Button>}
          </form>
        )}
        {picks.length > 0 && mode !== 'Selection' && <Button bare className="life-action" onClick={() => change('Selection')}>View {picks.length} selected</Button>}
      </div>
      {container && <div className="life-log-tools"><Button bare className="life-action" onClick={() => setContainer(null)}>Back to {terms ? 'results' : mode.toLowerCase()}</Button><h3>{container.title}</h3></div>}
      {picks.length === PLAYLIST_LIMIT && <p role="status">Selection full. Remove a photo to select another.</p>}
      {mode === 'Selection' && picks.length > 0 && <p className="life-muted">Picks stay here until you leave Photos. Save them in the order you selected them.</p>}
      {mode === 'Selection' && picks.length > 0 && <SaveSelection key={picks.map(p => p.id).join()} items={picks} />}
      {path && loading ? <p role="status">Loading photos…</p>
        : path && (error || data?.warnings?.length) && !items.length ? <p role="alert">Could not open Immich. <Button bare className="life-action" onClick={reload}>Retry</Button></p>
        : !items.length ? <p role="status">{mode === 'Selection' ? 'No photos selected.' : 'No photos found.'}{' '}
          {mode === 'Recent' && !terms && !date && !container
            ? <>Check the Immich connection or browse albums. <Button bare className="life-action" onClick={reload}>Retry</Button></>
            : <Button bare className="life-action" onClick={() => change('Recent')}>Browse recent photos</Button>}
        </p>
        : <div className="life-photo-grid">
          {items.slice(0, limit).map(item => {
            const group = CONTAINER.test(item.id);
            const name = item.title || formatDate(dateOf(item)) || 'Untitled';
            return (
              <div key={item.id} className="life-photo-item">
                <Button bare className="life-photo-open" aria-label={'Open ' + name} onClick={() => {
                  if (group) { setContainer(item); setLimit(48); return; }
                  const assets = items.filter(i => ASSET.test(i.id));
                  setView({ assets, initial: assets.indexOf(item) });
                }}>
                  {media(item) && <img src={media(item)} alt="" loading="lazy" />}
                  {group && <span>{name}</span>}
                  {video(item) && <IconPlayerPlay aria-label="Video" />}
                </Button>
                {!group && <Button bare className="life-photo-pick" aria-label={'Select ' + name}
                  disabled={picks.length >= PLAYLIST_LIMIT && !selected.has(item.id)}
                  aria-pressed={selected.has(item.id)} onClick={() => toggle(item)}>
                  <IconCheck size={19} />
                </Button>}
              </div>
            );
          })}
        </div>}
      {items.length > limit && <Button bare className="life-action" onClick={() => setLimit(limit + 48)}>Show more</Button>}
      {view && <Viewer {...view} selected={selected} toggle={toggle} close={() => setView(null)} />}
    </section>
  );
}
