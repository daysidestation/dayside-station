// shell/ReadOnDialog.jsx
// "Another screen…" of a Read button: sends a paged document to a screen, opened at its page. The same
// picker as Play on…, offering only the screens that show documents.
import React, { useMemo } from 'react';
import { FormDialog } from '@/lib/ui/FormDialog.jsx';
import { DispatchTargetPicker } from "../cast/DispatchTargetPicker.jsx";
import { pickerHeading } from "../actions/ItemDestinationPicker.jsx";
import { ITEM_VERBS } from "../shared/itemVerbs.js";

const { onScreen: READ } = ITEM_VERBS.reading;

/**
 * @param {Object} props
 * @param {{contentId: string, page?: number, range?: [number, number]}} props.document
 * @param {string|null} [props.title]
 * @param {boolean} props.opened
 * @param {() => void} props.onClose
 * @param {(result: {targetIds: string[]}) => void} [props.onComplete] - Called once it has been sent
 */
export function ReadOnDialog({ document, title = null, opened, onClose, onComplete }) {
  const source = useMemo(() => ({
    show: document, title, item: { contentId: document.contentId, title, mediaType: 'document' },
  }), [document, title]);
  return (
    <FormDialog opened={opened} onClose={onClose} title={pickerHeading(READ, title)}>
      {opened && <DispatchTargetPicker source={source} verb={READ} autoFocus
        onComplete={(result) => { onClose(); onComplete?.(result); }} />}
    </FormDialog>
  );
}

export default ReadOnDialog;
