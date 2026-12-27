// shell/ReadingControls.jsx
// The controls for a document open on another screen: turn the page, zoom,
// fit, pan, lay out and close it. A screen's Remote (PeekPanel) shows them in
// place of the transport row, and any page inside FleetProvider and
// PeekProvider can mount them by device id. They draw nothing until that
// screen's activities have an open document (fleet/openDocument.js), and only
// the buttons that activity lists for this viewer.
//
// What was asked shows at once and holds until the screen reports it
// (peek/intent.js, the `reading:*` specs in peek/intentControls.js).
import React, { useContext, useRef, useState } from 'react';
import {
  IconArrowDown, IconArrowLeft, IconArrowRight, IconArrowUp, IconMinus, IconPlus,
} from '@tabler/icons-react';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';
import { useHotkey } from '@/lib/hooks/useHotkey.js';
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { showsDocument } from "../fleet/openDocument.js";
import { useDevice } from "../fleet/useDevice.js";
import { useOpenDocument } from "../fleet/useOpenDocument.js";
import { deviceName } from "../fleet/deviceDisplay.js";
import { screenIdFor } from "../house/houseApi.js";
import { useSessionController } from "../controller/useSessionController.js";
import { useIntent } from "../peek/useIntent.js";
import { intentCue, intentWords, showsIntent } from "../peek/intent.js";
import { nextReadingZoom, readingRefusal } from "../peek/intentControls.js";
import { PlainButton } from "../shared/PlainButton.jsx";
import { SignInModal } from "../shared/SignInModal.jsx";
import { commandFailureCopy } from "./stateCopy.js";
import "../cast/Cast.scss";
import "./NowPlaying.scss";
import "./ReadingControls.scss";

const OFFLINE_COPY = commandFailureCopy({ code: 'DEVICE_OFFLINE' });
const LAYOUTS = [
  { to: 'auto', label: 'Auto', name: 'Automatic layout' },
  { to: 'single', label: 'Single', name: 'Single page' },
  { to: 'double', label: 'Double', name: 'Two pages' },
];
const PANS = [
  { direction: 'up', Icon: IconArrowUp },
  { direction: 'left', Icon: IconArrowLeft },
  { direction: 'right', Icon: IconArrowRight },
  { direction: 'down', Icon: IconArrowDown },
];

const span = (first, last) => (first === last ? `${first}` : `${first}–${last}`);

const phaseOf = (intent) => (showsIntent(intent?.state) ? intent.state : undefined);

function OpenDocument({ deviceId, reading, commands, hotkeys }) {
  const { device, entry } = useDevice(deviceId);
  // The words this viewer may send, less any the screen says it does not take.
  const words = useContext(FleetContext)?.registry?.byId?.get?.(screenIdFor(deviceId))?.capabilities?.reading ?? null;
  const takes = (word) => reading.actions.includes(word) && (!words || words.includes(word));

  const pageIntent = useIntent(deviceId, 'reading:page');
  const zoomIntent = useIntent(deviceId, 'reading:zoom');
  const fitIntent = useIntent(deviceId, 'reading:fit');
  const layoutIntent = useIntent(deviceId, 'reading:layout');
  const closeIntent = useIntent(deviceId, 'reading:close');

  const pages = pageIntent?.showIntent ? pageIntent.value : reading.pages;
  const zoom = zoomIntent?.showIntent ? zoomIntent.value.zoom : reading.zoom;
  const fit = fitIntent?.showIntent ? fitIntent.value : reading.fit;
  const layout = layoutIntent?.showIntent ? layoutIntent.value : reading.layout;
  // The article is the reported page's: a page asked for may be in the next one.
  const article = reading.label;
  const place = reading.pageCount ? `${span(pages.first, pages.last)} / ${reading.pageCount}` : span(pages.first, pages.last);

  const reason = entry?.offline ? 'This device is offline'
    : entry?.isStale ? 'This device state is out of date' : null;
  const [failure, setFailure] = useState(null);
  const presses = useRef(0);
  const run = (send, unsaid = null) => {
    presses.current += 1;
    const press = presses.current;
    setFailure(null);
    Promise.resolve(send()).catch((error) => {
      if (press !== presses.current) return;
      const copy = commandFailureCopy(error);
      if (copy === OFFLINE_COPY) setFailure(copy);
      // A pan has no intent to say what went wrong.
      else if (unsaid) setFailure(readingRefusal(error?.code, deviceName(device, deviceId), unsaid));
    });
  };

  const can = {
    prev: takes('turn') && !reason && pages.first > 1,
    next: takes('turn') && !reason && (!reading.pageCount || pages.last < reading.pageCount),
    in: takes('zoom') && !reason && nextReadingZoom(zoom, 'in') != null,
    out: takes('zoom') && !reason && nextReadingZoom(zoom, 'out') != null,
  };
  const turn = (to) => can[to] && run(() => commands.turn(to));
  const zoomBy = (to) => can[to] && run(() => commands.zoom(to));
  const pan = (direction) => run(() => commands.pan(direction), `${deviceName(device, deviceId)} didn't move the page`);

  const key = (match, act) => [match, () => (hotkeys ? act() : false)];
  useHotkey(...key('arrowleft', () => turn('prev')));
  useHotkey(...key('arrowright', () => turn('next')));
  // "+" is Shift and "=" on most keyboards; either zooms in, as on the reader.
  useHotkey(...key((event) => event.key === '+' || event.key === '=', () => zoomBy('in')));
  useHotkey(...key('-', () => zoomBy('out')));

  const intents = [pageIntent, zoomIntent, fitIntent, layoutIntent, closeIntent];
  const said = failure ?? intents.map(intentWords).find(Boolean) ?? null;
  // The page showing is announced where it is written, so its cue is left out.
  const cue = intents.slice(1).map(intentCue).find(Boolean) ?? null;
  const panning = takes('pan') && (reading.zoom > 1 || reading.fit === 'width');

  return (
    <div className="reading-controls" data-testid="reading-controls" role="group" aria-label="Document">
      <div className="reading-controls__pages">
        {takes('turn') && (
          <PlainButton className="np-icon-btn reading-controls__turn" aria-label="Previous page" data-intent={phaseOf(pageIntent)}
            disabled={!can.prev} onClick={() => turn('prev')}>
            <UiIcon name="back" size={28} />
          </PlainButton>
        )}
        <div className="reading-controls__place" role="status">
          {article && <span className="reading-controls__article" title={article} data-testid="reading-article">{article}</span>}
          <span className={article ? 'reading-controls__of' : 'reading-controls__article'} data-testid="reading-place">
            {place}
          </span>
        </div>
        {takes('turn') && (
          <PlainButton className="np-icon-btn reading-controls__turn" aria-label="Next page" data-intent={phaseOf(pageIntent)}
            disabled={!can.next} onClick={() => turn('next')}>
            <UiIcon name="forward" size={28} />
          </PlainButton>
        )}
      </div>

      <div className="reading-controls__view">
        {takes('zoom') && (
          <div className="reading-controls__set" role="group" aria-label="Zoom">
            <PlainButton className="np-icon-btn" aria-label="Zoom out" data-intent={phaseOf(zoomIntent)} disabled={!can.out} onClick={() => zoomBy('out')}>
              <IconMinus size={18} />
            </PlainButton>
            <span className="reading-controls__zoom" data-testid="reading-zoom">{Math.round(zoom * 100)}%</span>
            <PlainButton className="np-icon-btn" aria-label="Zoom in" data-intent={phaseOf(zoomIntent)} disabled={!can.in} onClick={() => zoomBy('in')}>
              <IconPlus size={18} />
            </PlainButton>
          </div>
        )}
        {takes('fit') && (
          <PlainButton className="np-go-live" data-intent={phaseOf(fitIntent)} disabled={!!reason}
            onClick={() => run(() => commands.fit(fit === 'width' ? 'page' : 'width'))}>
            {fit === 'width' ? 'Fit to page' : 'Fit to width'}
          </PlainButton>
        )}
        {takes('layout') && (
          <div className="reading-controls__set" role="group" aria-label="Page layout" data-intent={phaseOf(layoutIntent)}>
            {LAYOUTS.map(({ to, label, name }) => (
              <PlainButton key={to} className="np-go-live reading-controls__layout" aria-label={name} aria-pressed={layout === to}
                disabled={!!reason} onClick={() => run(() => commands.layout(to))}>
                {label}
              </PlainButton>
            ))}
          </div>
        )}
        {takes('close') && (
          <PlainButton className="np-go-live" data-intent={phaseOf(closeIntent)}
            disabled={!!reason} onClick={() => run(() => commands.close())}>
            Close document
          </PlainButton>
        )}
      </div>

      {panning && (
        <div className="reading-controls__pan" role="group" aria-label="Move the page">
          {PANS.map(({ direction, Icon }) => (
            <PlainButton key={direction} className={`np-icon-btn reading-controls__pan-${direction}`} aria-label={`Pan ${direction}`}
              disabled={!!reason} onClick={() => pan(direction)}>
              <Icon size={20} />
            </PlainButton>
          ))}
        </div>
      )}

      {reason && <div className="np-control-unavailable" role="status">{reason}</div>}
      {cue && <span className="media-sr-only" role="status" data-testid="reading-cue">{cue}</span>}
      {said && <div className="np-command-feedback" data-testid="reading-words" role="status">{said}</div>}
    </div>
  );
}

/** A document is on the screen and its pages are not known here: nobody is signed in, refused, or not said yet. */
function PagesUnknown({ deviceId, commands, hotkeys }) {
  const { device, entry } = useDevice(deviceId);
  const fleet = useContext(FleetContext);
  const access = fleet?.activityAccess;
  const words = fleet?.registry?.byId?.get?.(screenIdFor(deviceId))?.capabilities?.reading ?? null;
  const takes = (word) => !words || words.includes(word);
  const closeIntent = useIntent(deviceId, 'reading:close');
  const [failure, setFailure] = useState(null);
  const [signingIn, setSigningIn] = useState(false);
  const name = deviceName(device, deviceId);
  const signedOut = access?.signedOut?.has(deviceId) === true;
  const refused = access?.denied.has(deviceId) === true;
  const away = !!(entry?.offline || entry?.isStale);
  const reason = entry?.offline ? 'This device is offline'
    : entry?.isStale ? 'This device state is out of date'
      : signedOut ? `Sign in to see which page ${name} is on`
        : refused ? `This account can't see which page ${name} is on` : `Waiting for ${name} to say which page it is on`;
  // The station decides who may turn or close it: that needs no right to read the pages.
  const presses = useRef(0);
  const run = (send, unsaid) => {
    if (away) return false;
    presses.current += 1;
    const press = presses.current;
    setFailure(null);
    Promise.resolve(send()).catch((error) => {
      if (press !== presses.current) return;
      const copy = commandFailureCopy(error);
      setFailure(copy === OFFLINE_COPY ? copy : readingRefusal(error?.code, name, unsaid));
    });
    return true;
  };
  const turn = (to) => takes('turn') && run(() => commands.turn(to), `${name} didn't turn the page`);
  const close = () => run(() => commands.close(), `${name} didn't close the document`);
  useHotkey('arrowleft', () => (hotkeys ? turn('prev') : false));
  useHotkey('arrowright', () => (hotkeys ? turn('next') : false));
  const said = failure ?? intentWords(closeIntent) ?? intentCue(closeIntent);
  return (
    <div className="reading-controls reading-controls--unknown" data-testid="reading-unknown">
      <div className="np-control-unavailable" role="status">{reason}</div>
      <div className="reading-controls__set">
        {takes('turn') && (
          <PlainButton className="np-icon-btn reading-controls__turn" aria-label="Previous page" disabled={away} onClick={() => turn('prev')}>
            <UiIcon name="back" size={28} />
          </PlainButton>
        )}
        {takes('turn') && (
          <PlainButton className="np-icon-btn reading-controls__turn" aria-label="Next page" disabled={away} onClick={() => turn('next')}>
            <UiIcon name="forward" size={28} />
          </PlainButton>
        )}
        {signedOut && <PlainButton className="np-go-live" onClick={() => setSigningIn(true)}>Sign in</PlainButton>}
        {refused && <PlainButton className="np-go-live" onClick={() => access.retry(deviceId)}>Retry</PlainButton>}
        {takes('close') && (
          <PlainButton className="np-go-live" data-intent={phaseOf(closeIntent)} disabled={away} onClick={close}>
            Close document
          </PlainButton>
        )}
      </div>
      {said && <div className="np-command-feedback" data-testid="reading-words" role="status">{said}</div>}
      {signingIn && <SignInModal opened onClose={() => setSigningIn(false)} />}
    </div>
  );
}

/**
 * @param {Object} props
 * @param {string} props.deviceId - The screen showing the document
 * @param {boolean} [props.hotkeys] - Left and Right turn pages, + and - zoom, while mounted
 */
export function ReadingControls({ deviceId, hotkeys = false }) {
  const { controller, snapshot } = useSessionController({ deviceId });
  const reading = useOpenDocument(deviceId);
  if (!controller?.reading) return null;
  if (!reading) return showsDocument(snapshot) ? <PagesUnknown deviceId={deviceId} commands={controller.reading} hotkeys={hotkeys} /> : null;
  return <OpenDocument key={deviceId} deviceId={deviceId} reading={reading} commands={controller.reading} hotkeys={hotkeys} />;
}

export default ReadingControls;
