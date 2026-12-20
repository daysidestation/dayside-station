import { useEffect, useState } from 'react';
import { negotiateRequirements } from '../portable/surfaces.mjs';

function readSurface(gamepadPresence) {
  const pads = gamepadPresence?.();
  return { width: window.innerWidth, slots: pads?.fresh ? pads.slots : [] };
}

export function usePresentation(view, surface, registry) {
  const presence = surface?.gamepadPresence;
  const [display, setDisplay] = useState(() => readSurface(presence));
  useEffect(() => {
    if (!surface) return;
    function refresh() {
      const next = readSurface(presence);
      setDisplay((old) =>
        old.width === next.width &&
        old.slots.length === next.slots.length &&
        old.slots.every((id, i) => next.slots[i] === id)
          ? old
          : next,
      );
    }
    refresh();
    window.addEventListener('resize', refresh);
    window.addEventListener('focus', refresh);
    const timer = presence && setInterval(refresh, 400);
    return () => {
      clearInterval(timer);
      window.removeEventListener('resize', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [surface, presence]);
  // A phone is a remote for the room, not a second audience display.
  if (!view || !surface) return {};
  if (view.requirements?.length !== view.total) return { warning: 'Waiting for slide requirements' };

  const { bindings, participants } = view.roster;
  const respondents = new Set();
  for (const id of display.slots) {
    if (!view.fixedRoster || bindings[id]) respondents.add(bindings[id] ?? id);
  }
  for (const [device, holder] of Object.entries(bindings)) {
    if (view.fixedRoster ? device === 'teacher' : device.startsWith('phone:')) respondents.add(holder);
  }
  // Family membership is a directory. Only joined respondents are attending.
  const simultaneous = respondents.size;
  const audienceSize = view.fixedRoster
    ? participants.length
    : Math.max(1, new Set(Object.values(bindings)).size, surface.audienceSize ?? 0);
  const renderers = Object.fromEntries(
    Object.entries(registry).filter(([, descriptor]) => descriptor.Component),
  );
  const checks = negotiateRequirements(
    view.requirements,
    {
      width: display.width,
      audio: surface.audio,
      simultaneous,
      audienceSize,
      inputs: simultaneous ? surface.inputs : [],
    },
    renderers,
  );
  const failure = checks.find((check) => check.status === 'blocked' && check.index >= view.index);
  if (failure) {
    const messages = {
      size: 'Screen too narrow. Increase the display width.',
      input: simultaneous
        ? 'Required input unavailable.'
        : view.fixedRoster
          ? 'Reconnect the assigned controller.'
          : 'Connect a controller and press a button or approve a voting phone.',
      simultaneous:
        'Connected respondents ' +
        simultaneous +
        ' of ' +
        audienceSize +
        '. Connect the remaining controllers.',
      audio: 'Audio unavailable. Enable sound or provide a transcript.',
      module: 'Unsupported slide module or invalid content.',
    };
    return {
      warning: 'Slide ' + (failure.index + 1) + ' (' + failure.beatId + ') · ' + messages[failure.reason],
    };
  }
  const check = checks[view.index];
  return check.status === 'fallback' ? { transcript: view.beat.with[check.reason] } : {};
}
