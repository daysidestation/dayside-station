import { useNavigate } from 'react-router-dom';
import { Fragment, useEffect, useRef, useState } from 'react';
import {
  IconArrowBackUp, IconCheck, IconChevronDown, IconChevronLeft, IconChevronRight, IconChevronUp, IconDeviceGamepad2, IconMinus, IconMovie,
  IconMusic, IconPhoto, IconMicrophone2, IconPlayerPauseFilled, IconPlayerPlayFilled, IconPlus, IconSearch,
} from '@tabler/icons-react';
import ProfileAvatar from '@/lib/identity/ProfileAvatar.jsx';
import { normalizeImageUrl } from '@/lib/api.mjs';
import { Button } from '@/lib/ui';
import { ActionButton, Reason, Spinner } from './ActionButton.jsx';
import { STATE_WORDS, clockWords, controlKey, isRunning, lengthWords, performersOf, triggerState } from './words.js';

const SEARCH_FROM = 13;
const STEPS = [
  { id: 'announce', label: 'Announce' },
  { id: 'open', label: 'Open music' },
  { id: 'applause', label: 'Applause' },
];

/** A picture, or the icon of what it stands for when there is none. */
function Picture({ src, icon: Icon, className, size = 28 }) {
  const [failed, setFailed] = useState(null);
  const url = normalizeImageUrl(src);
  if (!url || failed === url) return <span className={`${className} sr-picture--none`}><Icon size={size} aria-hidden="true" /></span>;
  return <img className={className} src={url} alt="" draggable="false" loading="lazy" onError={() => setFailed(url)} />;
}

const failed = state => (state?.status === 'failed' ? state.reason : null);

function Performers({ scene, live, taps, enabled, show }) {
  const nextRef = useRef(null);
  useEffect(() => { nextRef.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  return <ul className="sr-performers">
    {performersOf(scene).map(performer => {
      const states = Object.fromEntries(STEPS.map(({ id }) => [id, performer.steps[id]
        && triggerState({ live, taps, sceneId: scene.id, triggerId: performer.steps[id].id })]));
      const isNext = enabled && Object.values(performer.steps).some(step => step.id === scene.next);
      const reason = STEPS.map(({ id }) => failed(states[id])).find(Boolean);
      return <li key={performer.id} ref={isNext ? nextRef : null} className="sr-performer" data-done={performer.done || undefined}>
        <span className="sr-face">
          <ProfileAvatar id={performer.person?.id} name={performer.name} size={160} />
          {performer.done && <span className="sr-check"><IconCheck size={16} stroke={3} aria-hidden="true" /></span>}
        </span>
        <div className="sr-performer__who">
          <h3>{performer.name}</h3>
          {performer.piece && <p>{performer.piece}</p>}
        </div>
        <div className="sr-steps">
          {STEPS.filter(({ id }) => performer.steps[id]).map(({ id, label }) => {
            const trigger = performer.steps[id];
            return <ActionButton key={id} label={trigger.kind === 'background' ? trigger.label : label} state={states[id]} primary={enabled && trigger.id === scene.next}
              done={Boolean(trigger.doneAt)} disabled={!enabled || Boolean(trigger.problem)}
              onPress={() => show.fire(scene.id, trigger.id)} />;
          })}
        </div>
        {reason && <Reason>{reason}</Reason>}
        {performer.problems.map(problem => <Reason key={problem}>{problem}</Reason>)}
      </li>;
    })}
  </ul>;
}

function Tile({ trigger, state, enabled, onPress }) {
  const { status } = state;
  const line = status === 'idle' ? (trigger.problem ? "Can't play" : clockWords(trigger.duration))
    : status === 'failed' ? 'Retry' : STATE_WORDS[status];
  return <Button bare className="sr-tile" data-state={status} data-done={Boolean(trigger.doneAt) || undefined}
    disabled={!enabled || Boolean(trigger.problem)} aria-busy={status === 'sending'}
    aria-disabled={status === 'sending' || undefined}
    onClick={() => { if (status !== 'sending') onPress(); }}>
    <span className="sr-tile__art">
      <Picture src={trigger.image} icon={IconMusic} className="sr-tile__picture" />
      {status === 'sending' && <span className="sr-tile__cover"><Spinner size={26} /></span>}
      {status !== 'sending' && trigger.doneAt && <span className="sr-check"><IconCheck size={16} stroke={3} aria-label="Sung" /></span>}
    </span>
    <span className="sr-tile__words">
      <span className="sr-tile__title">{trigger.title || trigger.label}</span>
      {line && <span className="sr-tile__line">{(status === 'on' || status === 'sent') && <span className={`sr-dot sr-dot--${status}`} aria-hidden="true" />}{line}</span>}
    </span>
  </Button>;
}

function Board({ scene, live, taps, enabled, show }) {
  const [search, setSearch] = useState('');
  const wanted = search.trim().toLowerCase();
  const items = scene.triggers.filter(trigger => (trigger.title || trigger.label).toLowerCase().includes(wanted));
  const rows = [];
  for (let index = 0; index < items.length; index += 2) rows.push(items.slice(index, index + 2));
  return <>
    {scene.triggers.length >= SEARCH_FROM && <label className="sr-search">
      <IconSearch size={22} aria-hidden="true" />
      <input type="search" value={search} placeholder={`Search ${scene.triggers.length}`} aria-label="Search"
        enterKeyHint="search" autoComplete="off" onChange={event => setSearch(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
    </label>}
    <div className="sr-tiles">
      {rows.map(row => {
        const states = row.map(trigger => triggerState({ live, taps, sceneId: scene.id, triggerId: trigger.id }));
        return <Fragment key={row[0].id}>
          {row.map((trigger, index) => <Tile key={trigger.id} trigger={trigger} state={states[index]} enabled={enabled}
            onPress={() => show.fire(scene.id, trigger.id)} />)}
          {/* Under the tile's own row, so no other tile moves sideways. */}
          {row.map((trigger, index) => {
            const reason = failed(states[index]) || trigger.why;
            return reason ? <Reason key={`${trigger.id}:why`}><b>{trigger.title || trigger.label}</b> {reason}</Reason> : null;
          })}
        </Fragment>;
      })}
    </div>
    {!items.length && <p className="sr-empty">{wanted ? `Nothing called “${search.trim()}”.` : 'There is nothing on this board.'}</p>}
  </>;
}

/** Volume with big steps and a slider. The last value asked for wins. */
function Volume({ scene, room, taps, enabled, show }) {
  const [wanted, setWanted] = useState(null);
  const latest = useRef(null);
  const busy = useRef(false);
  const value = wanted ?? room.volume;
  async function flush() {
    if (busy.current) return;
    busy.current = true;
    let sent;
    do {
      sent = latest.current;
      if (!await show.control(scene.id, 'volume', sent)) break;
    } while (latest.current !== sent);
    busy.current = false;
    // This value is done with: a later release of the slider must not send it again.
    latest.current = null;
    setWanted(null);
  }
  function change(next) {
    const bounded = Math.min(100, Math.max(0, next));
    latest.current = bounded;
    setWanted(bounded);
  }
  const step = amount => { change(value + amount); void flush(); };
  const reason = failed(taps[controlKey(scene.id, 'volume')]);
  return <div className="sr-volume" data-no-swipe>
    <div className="sr-volume__head"><span>Volume</span><output>{value}</output></div>
    <div className="sr-volume__row">
      <Button bare className="sr-button sr-button--square" aria-label="Volume down" disabled={!enabled || value <= 0} onClick={() => step(-5)}><IconMinus size={26} aria-hidden="true" /></Button>
      <input type="range" min="0" max="100" value={value} disabled={!enabled} aria-label="Volume" style={{ '--sr-level': `${value}%` }}
        onChange={event => change(Number(event.target.value))}
        onPointerUp={() => { if (latest.current !== null) void flush(); }} onKeyUp={() => { if (latest.current !== null) void flush(); }} />
      <Button bare className="sr-button sr-button--square" aria-label="Volume up" disabled={!enabled || value >= 100} onClick={() => step(5)}><IconPlus size={26} aria-hidden="true" /></Button>
    </div>
    {reason && <Reason>{reason}</Reason>}
  </div>;
}

function PausePlay({ scene, room, taps, enabled, show, what = '', primary = false }) {
  const paused = room?.media?.state === 'paused';
  const action = paused ? 'play' : 'pause';
  const either = taps[controlKey(scene.id, 'play')] ?? taps[controlKey(scene.id, 'pause')];
  return <>
    <ActionButton label={`${paused ? 'Play' : 'Pause'}${what}`} icon={paused ? IconPlayerPlayFilled : IconPlayerPauseFilled}
      state={either} primary={primary} disabled={!enabled} onPress={() => show.control(scene.id, action)} />
    {failed(either) && <Reason>{failed(either)}</Reason>}
  </>;
}

function Ambient({ scene, live, taps, enabled, show }) {
  const look = scene.triggers[0];
  const room = live.rooms?.[scene.room];
  const state = look && triggerState({ live, taps, sceneId: scene.id, triggerId: look.id });
  const up = state?.status === 'on' || state?.status === 'sent';
  return <div className="sr-ambient">
    {scene.note && <p className="sr-note">{scene.note}</p>}
    {look && <section className="sr-look">
      <Picture src={look.image} icon={IconPhoto} className="sr-look__picture" size={32} />
      <div className="sr-look__words">
        <h3>{look.title || look.label}</h3>
        {up && <p className="sr-onscreen"><span className={`sr-dot sr-dot--${state.status}`} aria-hidden="true" />{STATE_WORDS[state.status]}</p>}
      </div>
      <ActionButton label={up || look.doneAt ? 'Show again' : 'Show'} icon={IconPhoto} state={state} showSuccess={false}
        primary={enabled && !up && !look.doneAt} disabled={!enabled || Boolean(look.problem)}
        onPress={() => show.fire(scene.id, look.id)} />
      {(failed(state) || look.why) && <Reason>{failed(state) || look.why}</Reason>}
    </section>}
    {room && (scene.music === false ? <p className="sr-aside">This scene has no music.</p>
      : <PausePlay {...{ scene, room, taps, enabled, show }} what=" music" />)}
    {typeof room?.volume === 'number' && <Volume {...{ scene, room, taps, enabled, show }} />}
  </div>;
}

const PAD = [
  ['up', 'Up', IconChevronUp], ['left', 'Left', IconChevronLeft], ['select', 'OK', null],
  ['right', 'Right', IconChevronRight], ['down', 'Down', IconChevronDown], ['back', 'Back', IconArrowBackUp],
];

function Game({ scene, live, taps, enabled, show }) {
  const start = scene.triggers[0];
  const navigate = useNavigate();
  // The phone that started the game goes to its host controls as soon as there are any. Once: back from there, it stays here.
  const startedHere = useRef(false);
  const sessionId = live.rooms?.[scene.room]?.now?.sceneId === scene.id ? live.rooms[scene.room].game?.sessionId : null;
  const host = sessionId ? `/party-games/host/${encodeURIComponent(sessionId)}?back=show` : null;
  useEffect(() => {
    if (!host || !startedHere.current || !enabled) return;
    startedHere.current = false;
    navigate(host);
  }, [host, enabled, navigate]);
  if (!start) return null;
  const state = triggerState({ live, taps, sceneId: scene.id, triggerId: start.id });
  const now = live.rooms?.[scene.room]?.now;
  const open = now?.sceneId === scene.id && now.triggerId === start.id && isRunning(now);
  const reason = failed(state) || start.why;
  const padReason = PAD.map(([action]) => failed(taps[controlKey(scene.id, action)])).find(Boolean);
  if (!open) return <div className="sr-game">
    {start.image ? <Picture src={start.image} icon={IconDeviceGamepad2} className="sr-game__picture" size={56} /> : <IconDeviceGamepad2 size={88} stroke={1.25} aria-hidden="true" />}
    <h2>{start.title || scene.title}</h2>
    <ActionButton className="sr-button--big" label="Start game" icon={IconPlayerPlayFilled} state={state} primary={enabled}
      disabled={!enabled || Boolean(start.problem)} onPress={() => { startedHere.current = true; void show.fire(scene.id, start.id); }} />
    {reason && <Reason>{reason}</Reason>}
  </div>;
  return <div className="sr-game" data-no-swipe>
    <h2>{start.title || scene.title}</h2>
    {host && <Button bare className="sr-button sr-button--primary sr-button--big" disabled={!enabled} onClick={() => navigate(host)}><IconMicrophone2 size={22} aria-hidden="true" />Host controls</Button>}
    <div className="sr-pad" role="group" aria-label="Remote control">
      {PAD.map(([action, label, Icon]) => {
        const sending = taps[controlKey(scene.id, action)]?.status === 'sending';
        return <Button bare key={action} className={`sr-pad__key sr-pad__key--${action}`} aria-label={label} disabled={!enabled}
          aria-busy={sending} onClick={() => show.control(scene.id, action)}>
          {Icon && <Icon size={action === 'back' ? 26 : 44} aria-hidden="true" />}{(!Icon || action === 'back') && <span>{label}</span>}
        </Button>;
      })}
    </div>
    {padReason && <Reason>{padReason}</Reason>}
  </div>;
}

function Feature({ scene, live, taps, enabled, show }) {
  const play = scene.triggers[0];
  if (!play) return null;
  const room = live.rooms?.[scene.room];
  const state = triggerState({ live, taps, sceneId: scene.id, triggerId: play.id });
  const running = room?.now?.sceneId === scene.id && room.now.triggerId === play.id && isRunning(room.now);
  const total = room?.media?.duration || play.duration;
  const left = running && total && room.media?.position != null ? Math.max(0, total - room.media.position) : null;
  const reason = failed(state) || play.why;
  return <div className="sr-feature">
    <Picture src={play.image} icon={IconMovie} className="sr-feature__poster" size={64} />
    <div className="sr-feature__words">
      <h2>{play.title || scene.title}</h2>
      <p>{left != null ? `${lengthWords(left) || '<1 min'} left` : lengthWords(play.duration)}</p>
    </div>
    {left != null && <div className="sr-progress" aria-hidden="true"><span style={{ inlineSize: `${100 * (1 - left / total)}%` }} /></div>}
    <p className="sr-feature__after">When it ends, the {room?.label?.toLowerCase() ?? 'screen'} goes back to its picture.</p>
    {running && state.status !== 'failed' && state.status !== 'sending'
      ? <PausePlay {...{ scene, room, taps, enabled, show }} primary={enabled} />
      : <ActionButton className="sr-button--big" label="Play" icon={IconPlayerPlayFilled} state={state} primary={enabled}
        disabled={!enabled || Boolean(play.problem)} onPress={() => show.fire(scene.id, play.id)} />}
    {reason && <Reason>{reason}</Reason>}
  </div>;
}

/** What the scene's own screen shows between items: the show's title card, its background, or nothing. */
export function ScreenCards({ scene, live, taps, enabled, show }) {
  const now = live.rooms?.[scene.room]?.now;
  if (!live.rooms?.[scene.room]) return null;
  const cards = [
    ...(live.show?.hasTitleCard ? [['title', 'Title card']] : []), ['background', 'Background'], ['black', 'Black screen'],
  ];
  const up = isRunning(now) ? (now.kind === 'rest' ? 'background' : now.kind) : null;
  const reason = cards.map(([action]) => failed(taps[controlKey(scene.id, action)])).find(Boolean);
  return <section className="sr-cards" aria-label="Between items">
    <div className="sr-cards__row">
      {cards.map(([action, label]) => <Button bare key={action} className="sr-button" disabled={!enabled}
        aria-pressed={up === action} aria-busy={taps[controlKey(scene.id, action)]?.status === 'sending'}
        onClick={() => { if (taps[controlKey(scene.id, action)]?.status !== 'sending') show.control(scene.id, action); }}>{label}</Button>)}
    </div>
    {reason && <Reason>{reason}</Reason>}
  </section>;
}

const TYPES = { performers: Performers, board: Board, ambient: Ambient, game: Game, feature: Feature };

/** The controls of one scene. `enabled` is false while it is only being looked at. */
export function SceneControls(props) {
  const Type = TYPES[props.scene.type];
  // Every button of a broken scene carries the scene's own problem, which the page already says once at the top.
  const scene = { ...props.scene, triggers: props.scene.triggers.map(trigger => ({ ...trigger, why: props.said.includes(trigger.problem) ? null : trigger.problem })) };
  return Type ? <Type {...props} scene={scene} /> : <Reason>This page does not know how to run this scene.</Reason>;
}
