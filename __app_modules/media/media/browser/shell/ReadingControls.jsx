// shell/ReadingControls.jsx
// The controls for a document open on another screen: turn the page, zoom,
// fit, pan, lay out and close it. A screen's Remote (PeekPanel) shows them in
// place of the transport row, and any page inside FleetProvider and
// PeekProvider can mount them by device id. They draw nothing until that
// screen reports an open document (`snapshot.reading`).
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
import { useDevice } from "../fleet/useDevice.js";
import { deviceName } from "../fleet/deviceDisplay.js";
import { screenIdFor } from "../house/houseApi.js";
import { useSessionController } from "../controller/useSessionController.js";
import { useIntent } from "../peek/useIntent.js";
import { intentCue, intentWords, showsIntent } from "../peek/intent.js";
import { nextReadingZoom, readingPagesOf, readingRefusal } from "../peek/intentControls.js";
import { PlainButton } from "../shared/PlainButton.jsx";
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

/** "2 of 9" while the pages showing are in the article, else null. */
function articlePlace({ first, last }, range) {
  if (!Array.isArray(range) || last < range[0] || first > range[1]) return null;
  const from = Math.max(first, range[0]) - range[0] + 1;
  const to = Math.min(last, range[1]) - range[0] + 1;
  return `${span(from, to)} of ${range[1] - range[0] + 1}`;
}

const phaseOf = (intent) => (showsIntent(intent?.state) ? intent.state : undefined);

function OpenDocument({ deviceId, reading, commands, hotkeys }) {
  const { device, entry } = useDevice(deviceId);
  const registry = useContext(FleetContext)?.registry;
  // The words the screen says it takes; none said means unknown, so all are drawn.
  const words = registry?.byId?.get?.(screenIdFor(deviceId))?.capabilities?.reading ?? null;
  const takes = (word) => !words || words.includes(word);

  const pageIntent = useIntent(deviceId, 'reading:page');
  const zoomIntent = useIntent(deviceId, 'reading:zoom');
  const fitIntent = useIntent(deviceId, 'reading:fit');
  const layoutIntent = useIntent(deviceId, 'reading:layout');
  const closeIntent = useIntent(deviceId, 'reading:close');

  const pages = (pageIntent?.showIntent ? pageIntent.value : readingPagesOf({ reading })) ?? { first: reading.page, last: reading.page };
  const zoom = zoomIntent?.showIntent ? zoomIntent.value.zoom : reading.zoom;
  const fit = fitIntent?.showIntent ? fitIntent.value : reading.fit;
  const layout = layoutIntent?.showIntent ? layoutIntent.value : reading.layout;
  const article = articlePlace(pages, reading.range);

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
    next: takes('turn') && !reason && pages.last < reading.pageCount,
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
          {article && <span className="reading-controls__article" data-testid="reading-article">{article}</span>}
          <span className={article ? 'reading-controls__of' : 'reading-controls__article'} data-testid="reading-place">
            {span(pages.first, pages.last)} / {reading.pageCount}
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

/**
 * @param {Object} props
 * @param {string} props.deviceId - The screen showing the document
 * @param {boolean} [props.hotkeys] - Left and Right turn pages, + and - zoom, while mounted
 */
export function ReadingControls({ deviceId, hotkeys = false }) {
  const { controller, snapshot } = useSessionController({ deviceId });
  if (!snapshot?.reading || !controller?.reading) return null;
  return <OpenDocument key={deviceId} deviceId={deviceId} reading={snapshot.reading} commands={controller.reading} hotkeys={hotkeys} />;
}

export default ReadingControls;
