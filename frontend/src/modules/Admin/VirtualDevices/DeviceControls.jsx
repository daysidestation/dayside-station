import React, { useEffect, useId, useState } from 'react';
import { Alert } from '@mantine/core';
import { Button } from '../../../lib/ui/Button.jsx';
import { Select } from '../../../lib/ui/Select.jsx';
import { SceneCue } from './SceneCue.jsx';
import { visitorName } from './useVirtualDevices.js';
import './VirtualDevices.scss';

const Act = ({ className = '', ...props }) => <Button density="compact" variant="secondary" {...props} className={`vd-button ${className}`} />;
const startOf = (inputs) => Object.fromEntries(inputs.map(({ id, start }) => [id, start ?? '']));
const minutes = (iso, now) => {
  const left = Math.max(0, Date.parse(iso) - Date.parse(now));
  return left < 60_000 ? `${Math.ceil(left / 1000)} s` : `${Math.round(left / 60_000)} min`;
};

function NumberInput({ input, value, onChange, onSettle }) {
  const id = useId();
  return (
    <div className="vd-number">
      <label htmlFor={id}>{input.label}</label>
      <output htmlFor={id}>{value}<small>{input.unit}</small></output>
      <input id={id} type="range" min={input.min} max={input.max} step={input.step} value={value}
        aria-valuetext={`${value} ${input.unit ?? ''}`} onChange={(event) => onChange(Number(event.target.value))}
        onPointerUp={onSettle} onKeyUp={onSettle} />
    </div>
  );
}

const BLACK = new Set([1, 3, 6, 8, 10]);
const PITCH = ['C', 'C sharp', 'D', 'D sharp', 'E', 'F', 'F sharp', 'G', 'G sharp', 'A', 'A sharp', 'B'];

/** A keyboard that sounds a key the moment it is touched. */
function Keyboard({ device, input, onPlay }) {
  const notes = Array.from({ length: input.max - input.min + 1 }, (_, index) => input.min + index);
  return (
    <div className="vd-keyboard" role="group" aria-label={device.name} tabIndex={-1}>
      {notes.map((note) => <Button key={note} bare activation="press" data-black={BLACK.has(note % 12) || undefined}
        aria-label={`${PITCH[note % 12]} ${Math.floor(note / 12) - 1}`} onClick={() => onPlay(note)}>
        {note % 12 === 0 ? `C${note / 12 - 1}` : null}
      </Button>)}
    </div>
  );
}

/** One thing a device can do. A held one is changed while it runs by moving its slider. */
function Action({ device, action, run, onRun, onStop }) {
  const [values, setValues] = useState(() => startOf(action.values));
  const set = (id, value) => setValues((before) => ({ ...before, [id]: value }));
  const go = (more) => onRun({ device: device.id, action: action.id, values: { ...values, ...more } });
  const held = Boolean(run) && run.action === action.id;
  const [only] = action.values;

  if (only?.type === 'keys') return <Keyboard device={device} input={only} onPlay={(note) => go({ [only.id]: note })} />;
  if (action.type === 'event' && action.values.length === 1 && only.type === 'choice') {
    return (
      <div className="vd-choices" role="group" aria-label={`${device.name}: ${action.label}`}>
        {only.options.map(({ id, label }) => <Act key={id} onClick={() => go({ [only.id]: id })}>{label}</Act>)}
      </div>
    );
  }
  return (
    <form className="vd-action" onSubmit={(event) => { event.preventDefault(); void go(); }}>
      {action.values.map((input) => {
        if (input.type === 'number') {
          return <NumberInput key={input.id} input={input} value={values[input.id]} onChange={(value) => set(input.id, value)} onSettle={() => { if (held) void go(); }} />;
        }
        if (input.type === 'choice') {
          return <Select key={input.id} density="compact" className="vd-field" aria-label={input.label} value={values[input.id]} onChange={(event) => set(input.id, event.target.value)}>
            {input.options.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </Select>;
        }
        return <input key={input.id} className="ds-select vd-field" data-density="compact" type="text" maxLength={input.max} required autoComplete="off"
          aria-label={input.label} placeholder={input.hint ?? input.label} value={values[input.id]} onChange={(event) => set(input.id, event.target.value)} />;
      })}
      {held
        ? <Act variant="primary" onClick={() => onStop(run.id)} aria-label={`Stop: ${device.name}`}>Stop</Act>
        : <Act type="submit" aria-label={`${action.label}: ${device.name}`}>{action.label}</Act>}
    </form>
  );
}

/** The devices' own pictures of what came out of them, such as a printed page. */
const Output = ({ output }) => (
  <ul className="vd-output">{output.map(({ id, label, href }) => (
    <li key={id}>{href ? <a href={href} target="_blank" rel="noreferrer">{label}</a> : label}</li>
  ))}</ul>
);

function Device({ device, running, onRun, onStop, onFault }) {
  const heading = useId();
  const run = running.find(({ id }) => id === device.running);
  const broken = device.faults.find(({ id }) => id === device.fault?.id);
  const status = broken?.label ?? (device.connected ? device.reading : 'Nothing listens to it now');
  return (
    <li className={`vd-device${run ? ' vd-device--on' : ''}${broken ? ' vd-device--broken' : ''}`} aria-labelledby={heading}>
      <div className="vd-device__head">
        <div>
          <h3 id={heading}>{device.name}</h3>
          {status && <p>{status}</p>}
        </div>
        {device.faults.length > 0 && <Select density="compact" className="vd-fault" aria-label={`Trouble with ${device.name}`} value={device.fault?.id ?? ''}
          onChange={(event) => onFault(device.id, event.target.value || null)}>
          <option value="">Works</option>
          {device.faults.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </Select>}
      </div>
      <div className="vd-actions">
        {device.actions.map((action) => <Action key={action.id} device={device} action={action}
          run={run?.sequence || run?.scene ? null : run && { ...run, action: device.doing }} onRun={onRun} onStop={onStop} />)}
      </div>
      {device.output?.length > 0 && <Output output={device.output} />}
    </li>
  );
}

/** What is going on now, whoever began it. Everybody can stop everything. */
export function Running({ state, onStop, onNext }) {
  const { running, devices, recent, now } = state;
  const sceneOf = (run) => state.scenes.find(({ id }) => id === run.scene);
  const broken = devices.filter(({ fault }) => fault);
  const me = visitorName();
  const who = (visitor) => (visitor && visitor === me ? 'you' : 'another visitor');
  return (
    <section className="vd-running" aria-label="Running now">
      <div className="vd-running__head">
        <h2>{running.length ? 'Running now' : 'Nothing is running'}</h2>
        {(running.length > 0 || broken.length > 0) && <Act variant="primary" onClick={() => onStop()}>Stop everything</Act>}
      </div>
      {running.length > 0 && <ul>
        {running.map((run) => <li key={run.id}>
          <span><strong>{run.label}</strong><small>Started by {who(run.visitor)}, ends by itself in {minutes(run.endsAt, now)}</small></span>
          <Act onClick={() => onStop(run.id)} aria-label={`Stop ${run.label}`}>Stop</Act>
          {sceneOf(run) && <SceneCue run={run} scene={sceneOf(run)} onNext={onNext} />}
        </li>)}
      </ul>}
      {broken.length > 0 && <p>{broken.length === 1 ? `${broken[0].name} has a fault.` : `${broken.length} devices have a fault.`}</p>}
      <p className="vd-last" role="status">{recent[0] ? `Last: ${recent[0].text}` : 'Choose something below, and watch the app react.'}</p>
    </section>
  );
}

const length = (seconds) => (seconds < 90 ? `${seconds} seconds` : `${Math.round(seconds / 60)} minutes`);

/** The devices of one place: what can be played out there, then each device. */
function Place({ place, state, control }) {
  const heading = useId();
  const sequences = state.sequences.filter((each) => each.place === place);
  const devices = state.devices.filter((each) => each.place === place);
  const playing = (id) => state.running.find(({ sequence }) => sequence === id);
  return (
    <section className="vd-place" aria-labelledby={heading}>
      <h2 id={heading}>{place}</h2>
      {sequences.length > 0 && <ul className="vd-sequences">
        {sequences.map(({ id, name, summary, seconds }) => <li key={id}>
          <span><strong>{name}</strong><small>{summary}, {length(seconds)}</small></span>
          {playing(id) ? <Act onClick={() => control.stop(playing(id).id)} aria-label={`Stop ${name}`}>Stop</Act>
            : <Act onClick={() => control.run({ sequence: id })} aria-label={`Play ${name}`}>Play</Act>}
        </li>)}
      </ul>}
      <ul className="vd-devices">
        {devices.map((device) => <Device key={device.id} device={device} running={state.running}
          onRun={control.run} onStop={control.stop} onFault={control.setFault} />)}
      </ul>
    </section>
  );
}

export const placesOf = ({ devices }) => [...new Set(devices.map(({ place }) => place))];

/** Everything a visitor needs. `first` is the place to open; without it all places show at once. */
export function DeviceControls({ control, first }) {
  const { state, refusal } = control;
  const places = placesOf(state);
  const [chosen, setChosen] = useState(first);
  useEffect(() => { setChosen(first); }, [first]);
  const oneAtATime = first !== undefined;
  const place = places.includes(chosen) ? chosen : places[0];
  return (
    <div className="vd">
      <Running state={state} onStop={control.stop} onNext={control.next} />
      {refusal && <Alert color="red" role="alert" withCloseButton closeButtonLabel="Close" onClose={control.dismiss}>{refusal}</Alert>}
      {oneAtATime && places.length > 1 && <div className="vd-places" role="group" aria-label="Place">
        {places.map((each) => <Act key={each} variant={each === place ? 'primary' : 'secondary'} aria-pressed={each === place} onClick={() => setChosen(each)}>{each}</Act>)}
      </div>}
      {(oneAtATime ? [place] : places).map((each) => <Place key={each} place={each} state={state} control={control} />)}
    </div>
  );
}
