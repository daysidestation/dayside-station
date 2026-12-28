import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconBroadcast, IconChevronRight, IconDeviceGamepad2, IconDeviceTv, IconListDetails } from '@tabler/icons-react';
import { DaysideAPI } from '@/lib/api.mjs';
import { Button, Select } from '@/lib/ui';
import { whileDocumentVisible } from '@/lib/hooks/useVisibleRefresh.js';
import { hostedGames, hostLink, hostScreens } from '../../../games/party-games/browser/hosting.mjs';
import { ConfirmSheet } from './ShowList.jsx';

export const tabs = [
  { id: 'live', label: 'Live', icon: <IconBroadcast /> },
  { id: 'shows', label: 'Shows', icon: <IconListDetails /> },
  { id: 'games', label: 'Games', icon: <IconDeviceGamepad2 /> },
].map(tab => ({ ...tab, href: tab.id === 'live' ? '/showtime' : '/showtime?tab=' + tab.id }));

const refused = error => [401, 403].includes(error?.status);

function useScreens() {
  const [screens, setScreens] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => whileDocumentVisible(() => {
    let timer, request, active = true;
    async function poll() {
      request = new AbortController();
      const timeout = setTimeout(() => request.abort(), 8000);
      try {
        const result = await hostScreens(request.signal);
        if (!active) return;
        if (!Array.isArray(result.screens)) throw new Error();
        setScreens(result.screens);
        setError('');
      } catch (cause) {
        if (!active) return;
        if (refused(cause)) {
          setScreens(null);
          setError('Game host access required.');
          return;
        }
        setError('Checking the screen connection…');
      } finally {
        clearTimeout(timeout);
      }
      timer = setTimeout(poll, 4000);
    }
    void poll();
    return () => { active = false; clearTimeout(timer); request.abort(); };
  }), []);
  return { screens, error };
}

function ScreenRow({ screen }) {
  const { game, name, online } = screen;
  const content = <>
    <IconDeviceTv aria-hidden="true" />
    <span className="sr-show__words">
      <strong>{game?.title || name}</strong>
      <span className="sr-show__line">{game ? name : online ? 'Connected' : 'Not connected'}</span>
    </span>
    {game && <span className="st-action">Host <IconChevronRight size={18} /></span>}
  </>;
  return <li>{game
    ? <Link className="st-row" to={hostLink(game.sessionId)}>{content}</Link>
    : <div className="st-row">{content}</div>}</li>;
}

function Games({ screens, offline }) {
  const [games, setGames] = useState(null);
  const [target, setTarget] = useState('');
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [replace, setReplace] = useState(false);
  const [message, setMessage] = useState('');
  const [launched, setLaunched] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const sending = useRef(false);
  const screen = screens.find(item => item.id === target);
  const game = games?.find(item => item.definition_id === choice);
  useEffect(() => {
    let active = true;
    hostedGames().then(items => { if (active) setGames(items); },
      () => { if (active) setMessage('Couldn’t load games.'); });
    return () => { active = false; };
  }, [attempt]);

  async function launch(confirmed) {
    if (offline || !screen || !game || sending.current) return;
    sending.current = true;
    setBusy(true);
    setMessage('');
    const params = new URLSearchParams({ open: 'party-games/' + choice, ifBusy: 'ask' });
    if (confirmed) params.set('replaceOk', '1');
    try {
      const result = await DaysideAPI('api/v1/device/' + encodeURIComponent(target) + '/load?' + params);
      if (result?.ok === false || result?.error) throw new Error();
      setLaunched({ target, choice, prior: screen.game?.sessionId });
    } catch (error) {
      if (error?.status === 409 && !confirmed) setReplace(true);
      else setMessage(refused(error) ? 'You don’t have permission to control this screen.' : 'Couldn’t confirm the launch. Check the screen before retrying.');
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (!games) return <div role="status">{message || 'Loading games…'}
    {message && <Button bare className="sr-button" onClick={() => { setMessage(''); setAttempt(n => n + 1); }}>Retry</Button>}
  </div>;
  if (!games.length) return <p className="sr-empty">No games with phone controls available.</p>;
  return <div className="st-launch">
    <label>Game<Select disabled={busy} value={choice} onChange={e => { setLaunched(null); setChoice(e.target.value); setMessage(''); }}>
      <option value="">Choose a game</option>
      {games.map(item => <option key={item.definition_id} value={item.definition_id}>{item.title}</option>)}
    </Select></label>
    <label>Screen<Select disabled={busy} value={screen?.id ?? ''} onChange={e => { setLaunched(null); setTarget(e.target.value); setMessage(''); }}>
      <option value="">Choose a screen</option>
      {screens.map(item => <option key={item.id} value={item.id}>{item.name} · {item.game?.title || (item.online ? 'Connected' : 'Wake screen')}</option>)}
    </Select></label>
    <Button bare className="sr-button sr-button--primary" disabled={offline || !game || !screen || busy}
      onClick={() => screen.game ? setReplace(true) : launch(false)}>{busy ? 'Opening…' : 'Open on screen'}</Button>
    {message && <p role="status">{message}</p>}
    {!message && !busy && launched?.target === target && launched.choice === choice && screen &&
      (!screen.game || screen.game.sessionId === launched.prior) &&
      <p role="status">Finish setup on {screen.name}. Host controls appear here when the game starts.</p>}
    {screen?.game && <ul><ScreenRow screen={screen} /></ul>}
    <ConfirmSheet open={replace && Boolean(screen)} title={'Replace what’s on ' + screen?.name + '?'}
      message={'Opening ' + game?.title + ' interrupts the current activity.'} confirm="Replace and open"
      onClose={() => setReplace(false)} onConfirm={() => launch(true)} />
  </div>;
}

export function Showtime({ show, tab }) {
  const { screens, error } = useScreens();
  const { live, access, offline } = show;
  const running = live?.show && !access;
  return <section className="sr-list st-hub">
    {tab === 'live' && <>
      <h2 className="sr-list__head">Live</h2>
      {running && <Button bare className="st-row" disabled={offline} onClick={() => show.choose(false)}>
        <IconBroadcast aria-hidden="true" />
        <span className="sr-show__words"><strong>{live.show.title}</strong>
          <span className="sr-show__line">{live.scenes.find(scene => scene.id === live.sceneId)?.title || 'Ready to start'}</span>
        </span><span className="st-action">Resume <IconChevronRight size={18} /></span>
      </Button>}
      {offline && <p role="status">Reconnecting to shows…</p>}
      {!running && !offline && <Link className="st-row" to={tabs[1].href}><IconListDetails />Browse shows<IconChevronRight /></Link>}
      <Link className="st-row" to={tabs[2].href}><IconDeviceGamepad2 />Start a game<IconChevronRight /></Link>
    </>}
    <h2 className="sr-list__head">{tab === 'games' ? 'Games' : 'Screens'}</h2>
    {screens && error && <p role="status">{error}</p>}
    {!screens ? <p role="status">{error || 'Checking screens…'}</p>
      : !screens.length ? <p>No screens configured.</p>
      : tab === 'games' ? <Games screens={screens} offline={Boolean(error)} />
      : <ul>{screens.map(screen => <ScreenRow key={screen.id} screen={screen} />)}</ul>}
  </section>;
}
