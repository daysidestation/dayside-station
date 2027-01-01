import { ListShape } from '../../../lib/ui/LoadingLayouts.jsx';
import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { Alert, Button, Loader, Paper, Stack, Text } from '@mantine/core';
import { IconAlertTriangle, IconCircleCheck, IconExternalLink } from '@tabler/icons-react';
import { DaysideAPI } from '../../../lib/api.mjs';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import { useRefreshableRead } from '../../../lib/hooks/useRefreshableRead.js';
import { ConfirmModal } from '../../../lib/ui/ConfirmModal.jsx';
import { SubmitButton } from '../../../lib/ui/SubmitButton.jsx';
import { createAppLogger } from '../../../lib/ui/createAppLogger.js';
import { ErrorState, LoadingState } from '../../../lib/ui/states.jsx';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import { useVirtualDevices } from '../VirtualDevices/useVirtualDevices.js';
import { MemberAvatar } from '../shared/MemberAvatar.jsx';
import { CopyLink } from './CopyLink.jsx';
import { DemoStationLink } from './DemoStationLink.jsx';
import { Recording } from './Recording.jsx';
import { Scenes, openPages } from './Scenes.jsx';
import './Director.scss';

const PATH = 'api/v1/admin/director';
const BUSY_MS = 2000;
const IDLE_MS = 10_000;
/** In the address, because it is all that is left after the page reloads into the new household. */
const ASKED = 'start';
/** Also in the address: the scene that is being set or played. */
const SCENE = 'scene';
/** In a link to one moment: it is offered, and somebody still has to press Start. */
const MOMENT = 'moment';
const logger = createAppLogger('admin-director');

const TAKE_STATES = {
  preparing: 'A recording is being prepared', armed: 'A recording is about to begin', recording: 'A recording is running',
  interrupted: 'A recording was interrupted and has not ended', ended: 'The last recording has ended',
  returning: 'The last recording has ended, and the room is being handed back', unknown: 'A recording may be running: its record cannot be read',
};
const isBusy = last => ['making', 'restarting'].includes(last?.state);
const isMissing = error => error?.status === 404;

function when(iso) {
  const at = new Date(iso);
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return at.toDateString() === new Date().toDateString() ? time : `${at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`;
}

/** The status, read again and again. It stays as it was while the server is away. */
function useDirectorStatus() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const read = useCallback(async (isCurrent, signal) => {
    try {
      const next = await DaysideAPI(`${PATH}/status`, {}, 'GET', { signal });
      if (isCurrent()) { setStatus(next); setError(null); }
    } catch (failure) {
      if (isCurrent()) setError(failure);
    }
  }, []);
  // A server that is being stopped can take a request and never answer it.
  const onTimeout = useCallback(() => setError({ transient: true }), []);
  const { reload, poll, cancel } = useRefreshableRead(read, { timeoutMs: 8000, onTimeout });
  const busy = isBusy(status?.last);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    const timer = setInterval(() => { void poll(); }, busy ? BUSY_MS : IDLE_MS);
    return () => clearInterval(timer);
  }, [poll, busy]);
  const accept = useCallback(next => { cancel(); setStatus(next); setError(null); }, [cancel]);
  return { status, error, reload, accept };
}

function Progress({ last, away, open, heading }) {
  const view = (icon, title, ...lines) => (
    <Paper withBorder className="director-now">
      <span className="director-now__icon" aria-hidden="true">{icon}</span>
      <div className="director-now__text">
        <h2 ref={heading} tabIndex={-1}>{title}</h2>
        {lines}
      </div>
    </Paper>
  );
  const name = last && `“${last.title}”`;
  if (!last) return view(null, 'Nothing started yet', <Text key="hint" size="sm">Choose a scene or a moment below.</Text>);
  if (isBusy(last) && (away || last.state === 'restarting')) {
    return view(<Loader size="sm" />, 'Restarting the demo',
      <Text key="what" size="sm">{name} is made. The demo is away for a moment, and this page comes back by itself.</Text>);
  }
  if (last.state === 'making') {
    return view(<Loader size="sm" />, `Making ${name}`,
      <Text key="what" size="sm">Started at {when(last.startedAt)}. The demo stays up until the new household is made. Then it restarts.</Text>);
  }
  if (last.state === 'ready') {
    return view(<IconCircleCheck className="director-now__good" />, `${name} is ready`,
      <Text key="next">{last.next}</Text>,
      <div key="open" className="director-now__open">
        <Button component="a" href={open} target="_blank" size="md" rightSection={<IconExternalLink size={16} aria-hidden="true" />}
          aria-label={`Open ${open} in a new tab`}>Open</Button>
        <Text size="sm" c="dimmed"><code>{open}</code></Text>
      </div>,
      last.endedAt && <Text key="when" size="sm" c="dimmed">Ready since {when(last.endedAt)}</Text>);
  }
  return view(<IconAlertTriangle className="director-now__bad" />, `${name} was not started`,
    <Text key="same" size="sm">The demo is as it was. This is what the station said:</Text>,
    <blockquote key="reason">{last.reason}</blockquote>);
}

function Moment({ number, moment, again, blocked, why, onStart }) {
  return (
    <Paper component="li" withBorder className="director-moment">
      <div className="director-moment__who">
        <span aria-hidden="true"><MemberAvatar id={moment.who.id} name={moment.who.name} size={44} /></span>
      </div>
      <div className="director-moment__text">
        <h3><span aria-hidden="true">{number}. </span>{moment.title}</h3>
        <Text size="sm" c="dimmed">With {moment.who.name}, on <code>{moment.open}</code></Text>
        <Text size="sm">{moment.next}</Text>
      </div>
      <SubmitButton as={Button} type="button" size="md" variant={again ? 'filled' : 'default'} className="director-moment__start"
        blocked={blocked} aria-describedby={blocked ? why : undefined}
        aria-label={`${again ? 'Do it again' : 'Start'}: ${moment.title}`} onClick={() => onStart(moment)}>
        {again ? 'Do it again' : 'Start'}
      </SubmitButton>
      <div className="director-moment__link"><CopyLink kind={MOMENT} id={moment.id} name={moment.title} /></div>
    </Paper>
  );
}

export default function Director() {
  const auth = useContext(PublicAuthContext);
  return auth?.data && !auth.demo ? <DemoStationLink missing={<NoSuchPage />} /> : <DemoDirector />;
}
// A household without a demo answers this address like one that does not exist.
const NoSuchPage = () => <Navigate to="/admin/content/lists/menus" replace />;

function DemoDirector() {
  const list = useApiResource(`${PATH}/moments`, { dedupe: false, label: 'director' });
  const { status, error, reload, accept } = useDirectorStatus();
  const devices = useVirtualDevices();
  const [params, setParams] = useSearchParams();
  const [choice, setChoice] = useState(null);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState(null);
  const [blockedPages, setBlockedPages] = useState(false);
  const heading = useRef(null);

  const asked = params.get(ASKED);
  const last = status?.last ?? null;
  const busy = isBusy(last);
  // Whoever asked for this start is brought to its result, also after a reload.
  const scene = params.get(SCENE);
  const settled = Boolean(asked && last && !busy);
  useEffect(() => {
    if (!settled || !list.data) return;
    if (!scene) heading.current?.focus();
    setParams(current => { const rest = new URLSearchParams(current); rest.delete(ASKED); return rest; }, { replace: true });
  }, [settled, scene, list.data, setParams]);

  const linked = params.get(MOMENT);
  const statusRead = Boolean(status);
  useEffect(() => {
    if (!linked || !list.data || !statusRead) return;
    const moment = list.data.moments.find(({ id }) => id === linked);
    if (moment) setChoice(moment); else setFailure(`This demo has no moment called “${linked}”.`);
    setParams(current => { const rest = new URLSearchParams(current); rest.delete(MOMENT); return rest; }, { replace: true });
  }, [linked, list.data, statusRead, setParams]);

  if (isMissing(error) || isMissing(list.error)) return <NoSuchPage />;
  if (!list.data && list.error) return <ErrorState label="The moments" error={list.error} onRetry={list.reload} />;
  if (!status && error && !list.loading) return <ErrorState label="The Director" error={error} onRetry={reload} />;
  if (!list.data || !status) return <LoadingState componentId="DemoDirector" regionId="list"
    placeholder={DemoDirectorListShape} label="the moments" />;

  const { moments } = list.data;
  const { take, current } = status;
  const isAgain = moment => moment.id === current;
  /** Puts the demo at the scene's moment, or only opens its pages when it is there already. */
  const setScene = (next, fromMoment) => {
    setBlockedPages(false);
    if (fromMoment) { setChoice({ ...moments.find(({ id }) => id === next.moment), scene: next }); return; }
    setParams({ [SCENE]: next.id }, { replace: true });
    setBlockedPages(!openPages(next));
  };
  const start = async () => {
    // Now, while the browser still counts it as the person's own click. The pages reload into the new household.
    if (choice.scene) setBlockedPages(!openPages(choice.scene));
    setSending(true);
    setFailure(null);
    logger.info('director.start.asked', { moment: choice.id });
    try {
      const next = await DaysideAPI(`${PATH}/start`, { moment: choice.id }, 'POST');
      accept(next);
      setParams({ [ASKED]: next.last.id, ...(choice.scene ? { [SCENE]: choice.scene.id } : {}) }, { replace: true });
    } catch (refusal) {
      logger.warn('director.start.refused', { moment: choice.id, code: refusal.body?.code, status: refusal.status });
      setFailure(refusal.body?.error ?? 'The station did not answer, so it may or may not have started. See above.');
      await reload();
    }
    setSending(false);
    setChoice(null);
    // The dialog gives the focus back to its button first.
    if (!choice.scene) setTimeout(() => heading.current?.focus(), 50);
  };

  return (
    <Stack gap="lg" className="director">
      <div>
        <div className="ds-page-header"><h1 className="ds-page-title">Director</h1></div>
        <Text size="sm" c="dimmed">Play a whole scene, or start the demo at a named moment and go on by yourself. Do either again as often as you like.</Text>
      </div>
      {take && <Alert color={take.open ? 'yellow' : 'gray'} id="director-take" title={TAKE_STATES[take.state] ?? 'A recording is not finished'}>
        {take.open && `Nothing can be started until ${take.state === 'interrupted' ? 'its equipment is handed back' : 'it has ended'}, because a start replaces the household.`}
      </Alert>}
      <div role="status" id="director-now">
        <Progress last={last} away={Boolean(error?.transient)} heading={heading} open={moments.find(({ id }) => id === last?.moment)?.open ?? '/'} />
      </div>
      {error && !busy && <Text size="sm" role="alert">{error.status === 401 || error.status === 403
        ? 'You are no longer signed in as an administrator.' : 'The demo does not answer right now. Trying again.'}</Text>}
      {failure && <Alert color="red" role="alert" withCloseButton closeButtonLabel="Close" onClose={() => setFailure(null)}>{failure}</Alert>}
      <Scenes control={devices} status={status} moments={moments} chosen={scene} busy={busy || sending} blockedPages={blockedPages} onSet={setScene} />
      <Recording again={moments.find(isAgain)} onAgain={setChoice} onChange={reload} />
      <h2 id="director-moments">Moments</h2>
      <ol className="director-list" aria-labelledby="director-moments">
        {moments.map((moment, index) => <Moment key={moment.id} number={index + 1} moment={moment} again={isAgain(moment)} blocked={busy || Boolean(take?.open)}
          why={busy ? 'director-now' : 'director-take'} onStart={setChoice} />)}
      </ol>
      <ConfirmModal
        opened={choice !== null}
        onClose={() => setChoice(null)}
        onConfirm={start}
        loading={sending}
        confirmDisabled={busy || Boolean(take?.open)}
        title={choice && (choice.scene ? `Set “${choice.scene.name}”?` : isAgain(choice) ? `Do “${choice.title}” again?` : `Start “${choice.title}”?`)}
        confirmLabel={choice?.scene ? 'Set the scene' : choice && isAgain(choice) ? 'Do it again' : 'Start'}
      >
        {choice?.scene && <Text size="sm">The demo starts at “{choice.title}”, and the pages of the scene open in new windows.</Text>}
        <Text size="sm"><strong>Gone:</strong> everything people added or changed since the last start. Everybody is signed out except the head of the household.</Text>
        <Text size="sm"><strong>Kept:</strong> the sign-in of the head of the household, and all films and pictures.</Text>
        <Text size="sm">The demo stays up while the new household is made. Then it restarts, and open pages reload by themselves.</Text>
      </ConfirmModal>
    </Stack>
  );
}

function DemoDirectorListShape() {
  return <ListShape count={4} detail icon="avatar" className="director" />;
}
