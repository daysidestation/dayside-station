import { useEffect, useState } from 'react';
import { daysideApiResponse } from '@/lib/api.mjs';

const KEPT = /^:\/([0-9a-f]{32})$/i;
/** Whether an address in a note names a picture that is kept with the notes: `:/` and its ID. */
export const isNotePicture = address => KEPT.test(address ?? '');

/** A kept picture is asked for as the person, which an address in an <img> could not be. */
function KeptPicture({ id, alt }) {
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
        setShown({ address });
      }).catch(() => { if (!ctrl.signal.aborted) setShown({ missing: true }); });
    return () => { ctrl.abort(); if (address) URL.revokeObjectURL(address); };
  }, [id]);
  if (shown.missing) return <span className="notes-reader__no-picture">{alt ? `Picture not available: ${alt}` : 'Picture not available'}</span>;
  return shown.address ? <img src={shown.address} alt={alt ?? ''} /> : <span className="notes-reader__no-picture" role="status">Loading picture…</span>;
}

/** A picture in a note: one that is kept with the notes, or one on the web. */
export function NotePicture({ src, alt, title }) {
  const id = KEPT.exec(src ?? '')?.[1].toLowerCase();
  return id ? <KeptPicture key={id} id={id} alt={alt} /> : <img src={src} alt={alt} title={title} />;
}
