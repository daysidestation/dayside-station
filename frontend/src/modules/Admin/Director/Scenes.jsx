import React, { useEffect, useId, useRef, useState } from 'react';
import { Alert, Button, Paper, Text } from '@mantine/core';
import { IconCircle, IconCircleCheck, IconExternalLink } from '@tabler/icons-react';
import { CopyLink } from './CopyLink.jsx';
import { SceneCue } from '../VirtualDevices/SceneCue.jsx';
import { SCENE_WINDOW } from '../VirtualDevices/useVirtualDevices.js';

/** One window for each page of a scene, so that asking again does not open a second one. */
export function openPages({ id, pages }) {
  return pages.map(({ open }, index) => window.open(open, `${SCENE_WINDOW}${id}-${index}`)).every(Boolean);
}

function Check({ done, children }) {
  const Icon = done ? IconCircleCheck : IconCircle;
  return <li className={done ? 'scene-check scene-check--done' : 'scene-check'}><Icon size={20} role="img" aria-label={done ? 'Done' : 'Not yet'} /><div>{children}</div></li>;
}

/** What has to be true before the first step, each with the way to make it so. */
function Preparation({ scene, momentTitle, inPlace, blockedPages }) {
  const unheard = scene.devices.filter(({ connected }) => !connected);
  return (
    <ul className="scene-checks" aria-label="Before you begin">
      <Check done={inPlace}>{inPlace ? <>The demo is at “{momentTitle}”.</>
        : scene.played ? <>This scene was played already. “Again from the top” puts everything back.</> : <>The demo is not at “{momentTitle}” yet.</>}</Check>
      <Check done={unheard.length === 0}>{unheard.length === 0
        ? scene.devices.length ? 'The station listens to every device in the scene.' : 'The scene needs no device.'
        : <>Nothing listens yet to: {unheard.map(({ name }) => name).join(', ')}. Open the scene's pages.</>}</Check>
      <li className="scene-pages">
        {blockedPages && <Text size="sm">Your browser held back some windows. Open them here, or on the device they are for.</Text>}
        <ul>{scene.pages.map(({ on, open }, index) => <li key={open}>
          <span>{on}<code>{open}</code></span>
          <Button component="a" href={open} target={`${SCENE_WINDOW}${scene.id}-${index}`} variant="default" size="md" rightSection={<IconExternalLink size={16} aria-hidden="true" />} aria-label={`Open ${on}`}>Open</Button>
        </li>)}</ul>
      </li>
    </ul>
  );
}

function Scene({ scene, momentTitle, run, chosen, inPlace, busy, take, blockedPages, control, onSet }) {
  const id = useId();
  const heading = useRef(null);
  const [sending, setSending] = useState(false);
  const ready = inPlace && scene.devices.every(({ connected }) => connected);
  // Whoever chose a scene is brought to it, also after the demo has restarted.
  useEffect(() => { if (chosen && !busy) heading.current?.focus(); }, [chosen, busy]);
  const again = <Button size="md" variant={run && run.cue < scene.cues.length ? 'default' : 'filled'} disabled={busy || take} onClick={() => onSet(scene, true)}>Again from the top</Button>;
  const open = chosen || Boolean(run);
  const begin = async () => { setSending(true); await control.run({ scene: scene.id }); setSending(false); };
  return (
    <Paper component="li" withBorder className={`director-scene${open ? ' director-scene--open' : ''}`} aria-labelledby={id}>
      <div className="director-scene__head">
        <div>
          <h3 id={id} ref={heading} tabIndex={-1}>{scene.name}</h3>
          <Text size="sm">{scene.summary}.</Text>
          <Text size="sm" c="dimmed">Begins at “{momentTitle}”, {scene.cues.length} steps</Text>
        </div>
        {!open && <Button size="md" variant="default" disabled={busy || (take && !inPlace)} aria-label={`Set the scene: ${scene.name}`} onClick={() => onSet(scene, !inPlace)}>Set the scene</Button>}
        <div className="director-scene__link"><CopyLink kind="scene" id={scene.id} name={scene.name} /></div>
      </div>
      {open && control.refusal && <Alert color="red" role="alert" withCloseButton closeButtonLabel="Close" onClose={control.dismiss}>{control.refusal}</Alert>}
      {run && <>
        <SceneCue run={run} scene={scene} onNext={control.next} />
        <div className="director-actions"><Button size="md" variant="default" onClick={() => control.stop(run.id)}>Stop</Button>{again}</div>
      </>}
      {open && !run && (busy ? <Text size="sm">The demo is being put at “{momentTitle}”. Its open pages come back by themselves.</Text> : <>
        <p className="scene-ready" role="status">{ready ? 'Ready' : 'Not ready yet'}</p>
        <Preparation scene={scene} momentTitle={momentTitle} inPlace={inPlace} blockedPages={blockedPages} />
        <div className="director-actions">
          {inPlace ? <Button size="md" disabled={!ready} loading={sending} onClick={begin}>Begin</Button>
            : scene.played ? again : <Button size="md" disabled={take} onClick={() => onSet(scene, true)}>Set the scene</Button>}
        </div>
      </>)}
    </Paper>
  );
}

/** Whole scenes: the demo at a moment, the pages of everybody in it, and the devices on cue. */
export function Scenes({ control, status, moments, chosen, busy, blockedPages, onSet }) {
  const { state, error } = control;
  if (!state) return error && error.status !== 404 ? <Text size="sm" role="alert">The scenes cannot be read right now. Trying again.</Text> : null;
  if (!state.scenes.length) return null;
  const take = Boolean(status.take?.open);
  return (
    <section className="director-scenes" aria-labelledby="director-scenes">
      <h2 id="director-scenes">Scenes</h2>
      <Text size="sm" c="dimmed">Set a scene, and its pages open and its devices wait. Each step waits for you, for up to an hour.</Text>
      {take && <Text size="sm">A film take shows the devices of its own collector only. What a scene's devices do is seen in the apps, and not in the take.</Text>}
      <ol className="director-list" aria-labelledby="director-scenes">
        {state.scenes.map((scene) => <Scene key={scene.id} scene={scene} control={control} onSet={onSet} busy={busy} take={take}
          momentTitle={moments.find(({ id }) => id === scene.moment)?.title ?? scene.moment}
          run={state.running.find((run) => run.scene === scene.id)} chosen={chosen === scene.id}
          inPlace={!busy && status.current === scene.moment && !scene.played} blockedPages={blockedPages} />)}
      </ol>
    </section>
  );
}
