// shell/PlayOnButton.jsx
// Now Playing's one "Play on…" (ruling 2026-11-27): the existing picker (the
// screens this browser uses most first, More for the rest, each with its
// state), opened from one button instead of an inline device list. Moving
// (Stop it here) and several screens at once are inside the picker. The
// source is this device's session, so a pick hands it off (useHandOff).
import React, { useState } from 'react';
import { Button } from '@mantine/core';
import { IconCast } from '@tabler/icons-react';
import { FormDialog } from '@/lib/ui/FormDialog.jsx';
import { DispatchTargetPicker } from "../cast/DispatchTargetPicker.jsx";
import { pickerHeading } from "../actions/ItemDestinationPicker.jsx";
import { sendVerbOf } from "../shared/itemVerbs.js";
import mediaLog from "../logging/mediaLog.js";

export function PlayOnButton({ getSnapshot, onComplete, item, title = null }) {
  const [open, setOpen] = useState(false);
  const verb = sendVerbOf(item);
  const show = () => {
    setOpen(true);
    mediaLog.nowPlayingPlayOnOpened({ hasTitle: Boolean(title) });
  };
  return (
    <>
      <Button
        data-testid="np-play-on"
        className="np-play-on"
        variant="default"
        size="sm"
        radius="xl"
        leftSection={<IconCast size={16} aria-hidden />}
        aria-label={`${verb} on…`}
        title={`${verb} on…`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={show}
      >
        {verb} on…
      </Button>
      <FormDialog opened={open} onClose={() => setOpen(false)} title={pickerHeading(verb, title)}>
        {open && (
          <div data-testid="handoff-section">
            <DispatchTargetPicker
              source={{ getSnapshot, title, item }}
              verb={verb}
              autoFocus
              onComplete={result => { setOpen(false); onComplete?.(result); }}
            />
          </div>
        )}
      </FormDialog>
    </>
  );
}

export default PlayOnButton;
