/**
 * The TV and the cameras. The TV is any browser that shows one of the
 * household's screens, and it is steered as from the Media app. A camera sees
 * what somebody here says it sees, and has a bell beside it.
 */
import { idFrom, number } from './values.mjs';

const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
/** How much of a film is left when it is skipped to its end, so that the screen itself finishes it. */
const LAST_SECONDS = 5;

const steer = (id, label, action, describe = label.toLowerCase()) => ({
  id, label, type: 'event', values: [], describe: () => describe, perform: ({ say }) => { say({ as: 'remote', action }); },
});

export const tv = {
  kind: 'tv', place: 'TV and cameras', apps: ['TV'], faults: [],
  devices: ({ devices, screens }) => Object.entries(devices)
    .filter(([, { type, content_control: control } = {}]) => type === 'browser' && String(control?.topic).startsWith('screen:'))
    .map(([screen, { name, screen_path: address }]) => {
      const { online, snapshot } = screens?.stateOf(screen) ?? {};
      const film = online && snapshot?.currentItem ? { title: snapshot.currentItem.title, at: snapshot.position, length: snapshot.currentItem.duration, state: snapshot.state } : null;
      const now = !online ? `Open ${address} in a browser first` : film
        ? `${film.title}, ${film.state === 'paused' ? 'paused at' : 'at'} ${clock(film.at)}${film.length ? ` of ${clock(film.length)}` : ''}` : 'Nothing is playing';
      return { id: idFrom(screen), name: name ?? screen, screen, film, now };
    }),
  actions: () => [
    {
      id: 'skip', label: 'Skip ahead', type: 'event', values: [number('seconds', 'By', { min: 10, max: 600, step: 10, start: 30, unit: 's' })],
      describe: ({ seconds }) => `skip ahead ${seconds} s`, perform: ({ say, values }) => { say({ as: 'remote', action: 'seekRel', value: values.seconds }); },
    },
    {
      id: 'finish', label: 'Play the last seconds', type: 'event', values: [], describe: () => 'play the last seconds',
      perform({ device: { film }, say }) { if (film?.length) say({ as: 'remote', action: 'seekAbs', value: Math.max(0, film.length - LAST_SECONDS) }); },
    },
    steer('pause', 'Pause', 'pause'), steer('play', 'Go on', 'play'), steer('stop', 'Stop the film', 'stop'),
  ],
};

const see = (id, label, describe) => ({
  id, label, type: 'hold', values: [], describe: () => describe,
  beat: ({ say }) => { say({ as: 'sighting', sees: [id] }); }, rest: ({ say }) => { say({ as: 'sighting', sees: [] }); },
});

export const camera = {
  kind: 'camera', place: 'TV and cameras', apps: ['TV'], faults: [],
  devices: ({ devices }) => Object.entries(devices).filter(([, { type } = {}]) => type === 'ip-camera')
    .map(([id, { name }]) => ({ id: idFrom('camera', id), name: `Camera: ${name ?? id}`, camera: id })),
  actions: () => [
    { id: 'ring', label: 'Ring the bell', type: 'event', values: [], describe: () => 'the bell rings', perform: ({ say }) => { say({ as: 'ring' }); } },
    see('person', 'Somebody comes', 'somebody comes'), see('animal', 'A cat walks by', 'a cat walks by'), see('vehicle', 'A car stops', 'a car stops'),
  ],
};

export const SCREEN_KINDS = [tv, camera];
