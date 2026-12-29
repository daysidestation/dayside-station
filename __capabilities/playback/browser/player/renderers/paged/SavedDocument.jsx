import { useCallback, useEffect, useRef } from 'react';
import { getActionBus } from '../../../../../../frontend/src/lib/input/ActionBus.js';
import { useSavedPlace } from './useSavedPlace.js';

/**
 * A document that comes back where it was left, and that a remote can read from.
 *
 * Its place is saved as its pages turn. While it is open it takes the screen receiver's `reading:command`
 * from the ActionBus and answers `reading:handled` with what the reader did. It hands the Player its place
 * (`getReading`), whose page the session bridge keeps in the queue row, and its way out
 * (`closeDocument`): a Stop closes a document.
 * `placeId` is the id the item itself has, when it was opened by an older one: its place is read back by that id.
 * `Reader` draws it: pages from a manifest, or the flowing text of an ebook.
 */
export function SavedDocument({ Reader, onRegisterMediaAccess, placeId, ...props }) {
  const savePlace = useSavedPlace(placeId ?? props.contentId);
  const control = useRef(null);
  const place = useRef(null);

  const onPlace = useCallback((next, turned) => {
    place.current = next;
    savePlace(next, turned);
  }, [savePlace]);

  useEffect(() => {
    const bus = getActionBus();
    return bus.subscribe('reading:command', ({ commandId, ...command } = {}) => {
      const ok = control.current?.(command) === true;
      bus.emit('reading:handled', { commandId, ok });
    });
  }, []);

  useEffect(() => {
    if (typeof onRegisterMediaAccess !== 'function') return undefined;
    onRegisterMediaAccess({ getReading: () => place.current, closeDocument: () => control.current?.({ action: 'close' }) === true });
    return () => onRegisterMediaAccess({});
  }, [onRegisterMediaAccess]);

  return <Reader {...props} controlRef={control} onPlace={onPlace} />;
}
