// shell/ReadOnButton.jsx
// "Read on…": sends a paged document to a screen, opened at its page. The same
// picker as Play on…, offering only the screens that show documents.
import React, { useMemo, useState } from 'react';
import { Button } from '@/lib/ui/Button.jsx';
import { FormDialog } from '@/lib/ui/FormDialog.jsx';
import { DispatchTargetPicker } from "../cast/DispatchTargetPicker.jsx";
import { pickerHeading } from "../actions/ItemDestinationPicker.jsx";

/**
 * @param {Object} props
 * @param {{contentId: string, page?: number, range?: [number, number]}} props.document
 * @param {string|null} [props.title]
 * @param {(result: {targetIds: string[]}) => void} [props.onComplete] - Called once it has been sent
 */
export function ReadOnButton({ document, title = null, onOpen, onComplete }) {
  const [open, setOpen] = useState(false);
  const source = useMemo(() => ({
    document, title, item: { contentId: document.contentId, title, mediaType: 'document' },
  }), [document, title]);
  return (
    <>
      <Button variant="plain" density="compact" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => { setOpen(true); onOpen?.(); }}>
        Read on…
      </Button>
      <FormDialog opened={open} onClose={() => setOpen(false)} title={pickerHeading('Read', title)}>
        {open && <DispatchTargetPicker source={source} verb="Read" autoFocus
          onComplete={(result) => { setOpen(false); onComplete?.(result); }} />}
      </FormDialog>
    </>
  );
}

export default ReadOnButton;
