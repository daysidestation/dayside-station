import { useState } from 'react';
import { IconDeviceTv, IconPiano, IconVolume } from '@tabler/icons-react';
import { Button, Sheet } from '@/lib/ui';
import { placesFor, roomWords, roomsOf, sameRooms } from './words.js';

/** Which rooms this scene uses and where its sound is, and the way to run it somewhere else right now. */
export function RoomLine({ scene, live, isLive, disabled, onPlace }) {
  const [open, setOpen] = useState(false);
  const ids = roomsOf(live, scene);
  const places = placesFor(live, scene);
  if (!ids.length && !places.length) return null;
  const current = place => sameRooms(place.rooms, ids) && place.rooms[0] === ids[0];
  const Icon = live.rooms[ids[0]]?.kind === 'piano' ? IconPiano : IconDeviceTv;
  return <div className="sr-room">
    <Icon size={24} aria-hidden="true" />
    <p><b>{roomWords(live, ids) || 'No room'}</b>{ids.length > 1 && <span><IconVolume size={18} aria-hidden="true" />Sound in {live.rooms[ids[0]].label}</span>}</p>
    {places.length > 1 && <Button bare className="sr-button" disabled={disabled} onClick={() => setOpen(true)}>Change room</Button>}
    <Sheet open={open} onClose={() => setOpen(false)} title={isLive ? `Move ${scene.title}` : `Start ${scene.title}`}>
      <div className="sr-sheet">
        <p>{isLive ? 'It moves right away, and the room it leaves goes back to the background.' : 'It starts right away in the room you pick.'}</p>
        {places.map(place => <Button bare key={place.rooms.join()} className="sr-button sr-button--row" disabled={isLive && current(place)}
          onClick={() => { setOpen(false); onPlace(place.rooms); }}>
          <span className="sr-place"><span>{place.label}{isLive && current(place) ? ' (now)' : ''}</span>{place.sound && <span>{place.sound}</span>}</span>
        </Button>)}
      </div>
    </Sheet>
  </div>;
}
