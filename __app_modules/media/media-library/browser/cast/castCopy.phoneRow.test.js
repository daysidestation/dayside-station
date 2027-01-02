// The Play-on row for the phone tells the truth: a closed app cannot be played to.
// ops:docs/superpowers/specs/2026-11-26-phone-downloads-lifecycle.md §3.2.
import { describe, it, expect } from 'vitest';
import { statusIn } from '../fleet/fleetStatus.js';
import { pickerRowState } from './castCopy.js';

const rowState = ({ entry, device }) => pickerRowState({ entry, device, status: statusIn(null, device, entry) });

const phone = { id: 'phone', type: 'phone', content_control: { provider: 'phone-inbox' } };

describe('Play on: the phone row', () => {
  it('a phone not listening (never heard, offline, silent for two minutes) says how to make it listen and is disabled', () => {
    for (const entry of [null, { offline: true }, { isStale: true, displayState: 'uncertain', snapshot: { state: 'idle' } }]) {
      expect(rowState({ entry, device: phone })).toMatchObject({ text: 'Open the app on the phone to play here', disabled: true, tone: 'off' });
    }
  });

  it('a listening phone is offered as usual', () => {
    // One that is a report or two late listens still.
    for (const entry of [{ snapshot: { state: 'idle' } }, { isStale: true, displayState: 'idle', snapshot: { state: 'idle' } }]) {
      expect(rowState({ entry, device: phone })).toMatchObject({ disabled: false, text: 'On' });
    }
  });

  it('a screen that is offline is unchanged (Off, still offered: it can be woken)', () => {
    const s = rowState({ entry: { offline: true }, device: { id: 'office-tv', type: 'linux-pc' } });
    expect(s).toMatchObject({ text: 'Off', disabled: false });
  });
});
