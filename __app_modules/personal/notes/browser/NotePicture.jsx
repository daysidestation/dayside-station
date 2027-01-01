import { useEffect, useState } from 'react';
import { daysideApiResponse } from '@/lib/api.mjs';

import { Button, DataSlot, Skeleton, dataOutcome } from '@/lib/ui';
import { useNoteSession } from './useNoteSession.js';

function KeptPictureShape() {
  return <Skeleton height="100%" width="100%" />;
}

const KEPT = /^:\/([0-9a-f]{32})$/i;
/** Whether an address in a note names a picture that is kept with the notes: `:/` and its ID. */
export const isNotePicture = address => KEPT.test(address ?? '');

/** A kept picture is asked for as the person, which an address in an <img> could not be. */
function KeptPicture({ id, alt }) {
  const [revision, setRevision] = useState(0);
  const [shown, setShown] = useState({});
  useEffect(() => {
    const ctrl = new AbortController();
    let address = null;
    daysideApiResponse('/api/v1/notes/pictures/' + id, { signal: ctrl.signal, withContentType: false })
      .then(async answer => {
        if (!answer.ok) throw new Error('No picture');
        const file = await answer.blob();
        if (ctrl.signal.aborted) return;
        address = URL.createObjectURL(file);
        const image = new Image();
        image.src = address;
        await image.decode();
        if (!ctrl.signal.aborted) setShown({ address });
      }).catch(() => { if (!ctrl.signal.aborted) setShown({ missing: true }); });
    return () => { ctrl.abort(); if (address) URL.revokeObjectURL(address); };
  }, [id, revision]);
  const retry = () => { setShown({}); setRevision(value => value + 1); };
  return <DataSlot componentId="KeptPicture" regionId="picture" name="picture" className="notes-reader__picture"
    placeholder={KeptPictureShape} outcome={dataOutcome({ data: shown.address, error: shown.missing })}
    refused={<><span>{alt ? `Picture not available: ${alt}` : 'Picture not available'}</span><Button density="compact" onClick={retry}>Retry</Button></>}>
    <img src={shown.address} alt={alt ?? ''} onError={() => setShown({ missing: true })} />
  </DataSlot>;
}

/** A picture in a note: one that is kept with the notes, or one on the web. */
export function NotePicture({ src, alt, title }) {
  const session = useNoteSession();
  const id = KEPT.exec(src ?? '')?.[1].toLowerCase();
  return id ? <KeptPicture key={session + ':' + id} id={id} alt={alt} /> : <img className="notes-reader__picture" src={src} alt={alt} title={title} />;
}
