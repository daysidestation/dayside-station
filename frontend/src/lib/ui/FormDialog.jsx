import { Modal } from '@mantine/core';
import { useMergedRef } from '@mantine/hooks';
import { forwardRef, useLayoutEffect } from 'react';
import { overlayOpener } from './dismiss/overlayOpener.js';
import { useDismissLayer } from './dismiss/useDismissLayer.js';
import { useKeyboardViewport } from './useKeyboardViewport.js';
import './ds.scss';

/** A Mantine dialog whose editable form can scroll above the soft keyboard. A forwarded ref reaches the dialog element. */
export const FormDialog = forwardRef(function FormDialog({ opened, onClose, closeOnEscape = true, closeButtonProps, ...props }, ref) {
  const viewportRef = useKeyboardViewport(opened);
  const dialogRef = useMergedRef(viewportRef, ref);
  // Mantine returns focus to what has it when the dialog opens, so the opener must have it by then.
  useLayoutEffect(() => { if (opened) overlayOpener()?.focus?.({ preventScroll: true }); }, [opened]);
  // A busy form still holds the top of the stack: Back stays on the page and closes nothing.
  const usesDismissStack = useDismissLayer(opened, closeOnEscape ? onClose : undefined, { managed: !closeOnEscape });
  return (
    <Modal
      {...props}
      opened={opened}
      onClose={onClose}
      closeButtonProps={{ 'aria-label': 'Close dialog', ...closeButtonProps }}
      closeOnEscape={!usesDismissStack && closeOnEscape}
      ref={dialogRef}
    />
  );
});
