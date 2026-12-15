import { useEffect, useRef, useState } from 'react';
import { Button, Group, Menu, NativeSelect, TextInput, Text, UnstyledButton } from '@mantine/core';
import { Sheet } from '@/lib/ui';
import { createAppLogger } from "../../../../../frontend/src/lib/ui/createAppLogger.js";
import { useBarcodeScanner } from "../../../../../frontend/src/lib/camera/useBarcodeScanner.js";
import { ScannerAssist, ScannerControls } from "../../../../../frontend/src/lib/camera/ScannerAssist.jsx";
import { MoveDayItems, MENU_CLASSES } from "../today/MoveDayControl.jsx";
import { dayLabel } from "../today/moveDays.js";
import { localTodayISO } from "../today/mealBuckets.js";

const logger = createAppLogger('health').child('quick-scan');

const BLANK_POSTER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
export const TOAST_MS = { logged: 6000, unknown: 9000, failed: 9000, undone: 2500 };
const MAX_TOASTS = 3;

/**
 * Where a logged food is, and the way to put it somewhere else: the day and the
 * meal it went to, which opens the same day choices as the Today page's capture
 * card plus the meals. Without `onMove` it is only a label.
 */
function PlaceControl({ toast, today, meals, place, onMove, onOpenChange }) {
  const [open, setOpen] = useState(false);
  const change = value => { setOpen(value); onOpenChange(value); };
  if (!onMove) return <span>{place}</span>;
  const pick = target => { change(false); onMove(target); };
  return <Menu opened={open} onChange={change} position="top-start" withinPortal={false} zIndex={400}
    disabled={toast.busy} classNames={MENU_CLASSES} closeOnEscape>
    <Menu.Target>
      <UnstyledButton className="health-quickscan__place" disabled={toast.busy}
        aria-label={`${toast.name} is in ${place}. Change the day or meal`}>
        {toast.busy ? 'Moving…' : place}
      </UnstyledButton>
    </Menu.Target>
    <Menu.Dropdown>
      <Menu.Label>Day</Menu.Label>
      <MoveDayItems date={toast.date} today={today} onPick={date => pick({ date })} />
      {meals?.length > 1 && <>
        <Menu.Divider />
        <Menu.Label>Meal</Menu.Label>
        {meals.filter(meal => meal.value !== toast.meal).map(meal => (
          <Menu.Item key={meal.value} onClick={() => pick({ meal: meal.value })}>{meal.label}</Menu.Item>
        ))}
      </>}
    </Menu.Dropdown>
  </Menu>;
}

/**
 * Scan after scan, from the home-screen shortcut.
 *
 * The camera never stops and nothing asks for a tap between items. Each beep
 * becomes a card: the code is looked up and logged at once. A logged card names
 * the food and where it went ("170 kcal · Today, Lunch"), offers Undo, and closes
 * itself after six seconds. Tapping the day and meal moves the food to another
 * day or meal (`onMove(operationId, { date } | { meal })`, which resolves to a
 * MoveResult value). A code that is unknown but a few digits from a food the
 * owner has scanned before (a camera misread) logs that food, saying so. A code
 * nobody knows says so and the camera keeps going; entering its details is
 * offered, never required. The only way out is Done, or Back.
 */
export function QuickScanSession({ onClose, onDecode, onConfirm, onDone, onUnknown, onUndo, onMove, bucket, meals, date, today }) {
  const videoRef = useRef(null);
  const live = useRef(true);
  const controllers = useRef(new Set());
  const timers = useRef(new Map());
  const targetRef = useRef(bucket);
  const [target, setTarget] = useState(bucket);
  const [toasts, setToasts] = useState([]);
  const [paused, setPaused] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [manualUpc, setManualUpc] = useState('');
  const [placeMenu, setPlaceMenu] = useState(null);
  targetRef.current = target;
  const currentDay = today || localTodayISO();
  const logDate = date || currentDay;
  const mealLabel = id => meals?.find(meal => meal.value === id)?.label;

  const scanner = useBarcodeScanner({
    active: !paused, continuous: true, restartKey: generation, videoRef, logger,
    onDecode: upc => { if (live.current) void handle(upc); },
  });
  const { cameraState } = scanner;
  const deniedRef = useRef(false);
  deniedRef.current = cameraState === 'denied';

  useEffect(() => {
    live.current = true;
    const pause = () => setPaused(true);
    const onVisibility = () => {
      if (document.hidden) { pause(); return; }
      // Back from the shade or another app: the camera comes back by itself, and a refused
      // camera is asked again (the owner may just have allowed it in Settings).
      setPaused(false);
      if (deniedRef.current) setGeneration(value => value + 1);
    };
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('freeze', pause);
    window.addEventListener('pagehide', pause);
    window.addEventListener('dayside:hidden', pause);
    logger.info('opened', { bucket });
    return () => {
      live.current = false;
      controllers.current.forEach(controller => controller.abort());
      timers.current.forEach(timer => clearTimeout(timer));
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('freeze', pause);
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('dayside:hidden', pause);
    };
  }, []);

  // A card retires on its own; one busy with a request, or with its menu open, waits.
  const arm = (id, ms) => {
    clearTimeout(timers.current.get(id));
    timers.current.set(id, setTimeout(() => {
      timers.current.delete(id);
      if (live.current) setToasts(list => list.filter(toast => toast.id !== id || toast.busy));
    }, ms));
  };
  const update = (id, patch) => {
    if (!live.current) return;
    setToasts(list => list.map(toast => (toast.id === id ? { ...toast, ...patch } : toast)));
    const ms = TOAST_MS[patch.state];
    if (ms) arm(id, ms);
  };

  const beep = () => {
    const bridge = window.DaysidePhoneShortcut;
    if (typeof bridge?.postMessage === 'function') bridge.postMessage('barcode-beep');
  };

  async function handle(upc) {
    beep();
    const id = crypto.randomUUID();
    const meal = targetRef.current;
    setToasts(list => [{ id, upc, state: 'reading' }, ...list].slice(0, MAX_TOASTS));
    logger.info('scan.read', { upc });
    const controller = new AbortController();
    controllers.current.add(controller);
    try {
      const found = await onDecode(upc, meal, controller.signal);
      if (!live.current || controller.signal.aborted) return;
      const item = found?.product ? found : found?.suggestions?.[0];
      if (!item?.product) {
        logger.info('scan.unknown', { upc });
        update(id, { state: 'unknown' });
        return;
      }
      const guessed = !found.product;
      update(id, { state: 'logging', name: item.product.name });
      const operationId = crypto.randomUUID();
      const confirmed = await onConfirm({ operationId, upc: item.upc, product: item.product, bucket: meal });
      logger.info('scan.logged', { upc, loggedUpc: item.upc, guessed, meal });
      update(id, { state: 'logged', name: item.product.name, kcal: item.product.calories, meal, date: logDate,
        guessed, undoToken: confirmed?.undoToken, operationId });
    } catch (err) {
      if (!live.current || controller.signal.aborted) return;
      logger.warn('scan.failed', { upc, error: err?.message, status: err?.status });
      update(id, { state: 'failed', message: err?.body?.error });
    } finally {
      controllers.current.delete(controller);
    }
  }

  const undo = async toast => {
    if (!toast.undoToken || toast.busy) return;
    update(toast.id, { busy: true });
    const success = await onUndo(toast.undoToken, message => update(toast.id, { busy: false, message }), `undo-${toast.operationId}`);
    logger.info('scan.undo', { upc: toast.upc, success });
    if (success) update(toast.id, { busy: false, state: 'undone' });
    else update(toast.id, { busy: false });
  };

  // A move changes the food's rows, so the log's Undo no longer applies to it.
  const move = async (toast, change) => {
    if (!onMove || toast.busy) return;
    update(toast.id, { busy: true, note: null });
    let outcome;
    try {
      outcome = await onMove(toast.operationId, change);
    } catch (err) {
      logger.warn('scan.move.failed', { upc: toast.upc, error: err?.message });
      outcome = 'not-moved';
    }
    logger.info('scan.move', { upc: toast.upc, ...change, outcome });
    if (outcome === 'moved') {
      update(toast.id, { busy: false, state: 'logged', undoToken: null, ...change });
    } else {
      update(toast.id, { busy: false, state: 'logged',
        note: outcome === 'unknown' ? 'Not sure it moved. Check after Done.' : outcome === 'unchanged' ? null : 'Could not move it.' });
    }
  };

  const placeOpen = (toast, open) => {
    setPlaceMenu(open ? toast.id : null);
    if (open) clearTimeout(timers.current.get(toast.id));
    else arm(toast.id, TOAST_MS.logged);
  };

  const submitManual = event => {
    event.preventDefault();
    const upc = manualUpc.trim();
    if (!upc) return;
    setManualUpc('');
    void handle(upc);
  };

  const denied = cameraState === 'denied';
  const line = toast => ({
    reading: 'Got it…',
    logging: `Logging ${toast.name}…`,
    unknown: `Not found: ${toast.upc}`,
    failed: toast.message || 'Could not log that one. Scan it again.',
    undone: `Removed ${toast.name}`,
  }[toast.state]);
  const place = toast => [dayLabel(toast.date, currentDay), mealLabel(toast.meal)].filter(Boolean).join(', ');

  const topBar = (
    <div className="health-quickscan__bar">
      {meals?.length > 0 && (
        <NativeSelect aria-label="Meal" data={meals} value={target} onChange={event => setTarget(event.target.value)}
          classNames={{ root: 'health-quickscan__meal', input: 'health-quickscan__meal-input', section: 'health-quickscan__meal-chevron' }} />
      )}
      <span className="health-quickscan__bar-end">
        <ScannerControls scanner={scanner} chipClassName="health-quickscan__pill" />
      </span>
    </div>
  );

  return (
    <Sheet open onClose={onClose} title="Scan barcode" hideTitle headerContent={topBar} placement="fullscreen"
      closeClassName="health-quickscan__pill health-quickscan__close" closeOnEscape={placeMenu == null}>
      <div className="health-quickscan">
        {/* The WebView paints a stretched play glyph on a <video> until its first frame: the poster
            is blank and the element stays hidden until the stream is live. */}
        <video ref={videoRef} muted playsInline autoPlay poster={BLANK_POSTER}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', maxHeight: 'none',
            display: 'block', objectFit: 'cover', objectPosition: 'center',
            opacity: cameraState === 'live' ? 1 : 0, transition: 'opacity 120ms' }} />
        {!denied && <>
          <div aria-hidden="true" className="health-quickscan__box">
            <span className="health-quickscan__corner health-quickscan__corner--tl" />
            <span className="health-quickscan__corner health-quickscan__corner--tr" />
            <span className="health-quickscan__corner health-quickscan__corner--bl" />
            <span className="health-quickscan__corner health-quickscan__corner--br" />
            <span className="health-quickscan__line" />
          </div>
          <ScannerAssist scanner={scanner} controls={false} hint="intro" hintClassName="health-quickscan__hint" />
        </>}
      </div>
      <div className="health-quickscan__bottom">
        {toasts.map(toast => (toast.state === 'logged' ? (
          <div key={toast.id} role="status" className="health-quickscan__card health-quickscan__card--logged">
            <div className="health-quickscan__card-text">
              <span className="health-quickscan__card-name">{toast.guessed ? `${toast.name} (closest match)` : toast.name}</span>
              <span className="health-quickscan__card-detail">
                {toast.kcal != null ? `${toast.kcal} kcal · ` : null}
                <PlaceControl toast={toast} today={currentDay} meals={meals} place={place(toast)}
                  onMove={onMove && toast.operationId ? change => move(toast, change) : null}
                  onOpenChange={open => placeOpen(toast, open)} />
              </span>
              {toast.note || toast.message ? <span className="health-quickscan__card-note">{toast.note || toast.message}</span> : null}
            </div>
            {toast.undoToken && (
              <Button className="health-quickscan__undo" variant="subtle" size="compact-md" loading={toast.busy}
                aria-label="Undo logged item" onClick={() => undo(toast)}>Undo</Button>
            )}
          </div>
        ) : (
          <div key={toast.id} role="status" className="health-quickscan__card">
            <Text size="sm" fw={600} className="health-quickscan__card-line">{line(toast)}</Text>
            {toast.state === 'unknown' && onUnknown && (
              <Button className="health-quickscan__undo" variant="subtle" size="compact-md"
                onClick={() => onUnknown(toast.upc, target)}>Add details</Button>
            )}
          </div>
        )))}
        {denied && !toasts.length && (
          <Text size="sm" className="health-quickscan__denied">Camera is off. Allow it in Settings, or type the number.</Text>
        )}
        {denied && (
          <Group component="form" gap="xs" wrap="nowrap" onSubmit={submitManual}>
            <TextInput size="md" inputMode="numeric" placeholder="UPC number" value={manualUpc}
              onChange={event => setManualUpc(event.target.value)} aria-label="Manual UPC entry" />
            <Button type="submit" size="md" variant="outline" className="health-quickscan__outline" disabled={!manualUpc.trim()}>Look up</Button>
          </Group>
        )}
        <Button size="md" fullWidth radius="xl" className="health-quickscan__done" onClick={onDone}>Done</Button>
      </div>
    </Sheet>
  );
}

export default QuickScanSession;
