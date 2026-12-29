import { lazy } from 'react';
import { readMaterial } from '../portable/music/instruction.mjs';

const Lesson = lazy(() => import('./teacher/LivePiano.jsx'));
const Editor = lazy(() => import('./teacher/PreparePiano.jsx'));

export function createPianoProvider({ passage = false } = {}) {
  return {
    Lesson, Editor, label: passage ? 'Piano passage' : 'Piano scale',
    initial: () => passage ? null : { owner: 'piano', id: 'scale-C', revision: '1' },
    describe(material) {
      const item = readMaterial(material);
      return item ? item.title + (item.passage ? ' · Bars ' + item.passage : '') : 'Choose a score';
    },
    validate(config, mode) {
      const item = readMaterial(config?.material);
      return Boolean(item && Boolean(item.passage) === passage && ['supervised', 'instructor-led'].includes(mode));
    },
    open: (snapshot, { direct }) => ({ direct, sessionId: snapshot.sessionId, slotId: snapshot.slotId }),
    dispatch(handle, command) {
      // The private socket accepts at most 4 KiB. A longer take can
      // attribute its entire batch once, only if every source agrees.
      if (command.type === 'check' && command.notes.length > 100) {
        if (!command.notes.every(note => note.source === 'student')) return;
        return handle.direct?.('activity', { type: 'check', source: 'student', notes: command.notes.map(note => note.midi) });
      }
      return handle.direct?.('activity', command);
    },
    close(handle) { handle.direct = null; },
  };
}
