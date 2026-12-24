/**
 * Screen previews: looking at a room's screen from a desktop browser.
 *
 * A screen that says `desktop: preview` is one physical display. Opened on that
 * display it is the screen. Opened in a desktop browser it is a preview: the same
 * config, menu and proportions, but no device. It takes no commands, reports no
 * playback, and its requests are read-only, so nothing done in it reaches the room.
 *
 * The preview is drawn in a frame exactly `resolution` in size, and the frame is
 * scaled to the window. Everything inside therefore measures the window the real
 * display has (viewport units, innerWidth, fixed positioning) and lays out the same.
 *
 * When it is unclear what is showing the page, the page is the screen: a wrong
 * guess must never cut the real display off from its commands.
 */

/** The preview frame's window name. It survives reloads and navigation inside the frame. */
export const PREVIEW_FRAME_NAME = 'dayside-screen-preview';

const DESKTOP = /Macintosh|Windows NT|CrOS|X11/;
const NOT_DESKTOP = /Android|DaysideKiosk|; wv\)|SMART-TV|Tizen|Web0S|Mobile/i;

/** An ordinary desktop browser, by what it says it is. Never by window size. */
export function isDesktopBrowser(userAgent) {
  return typeof userAgent === 'string' && DESKTOP.test(userAgent) && !NOT_DESKTOP.test(userAgent);
}

const usable = (n) => Number.isFinite(n) && n > 0;

/** Whether this page should show the screen as a preview. */
export function isScreenPreview(config, userAgent) {
  return config?.desktop === 'preview'
    && usable(config.resolution?.width) && usable(config.resolution?.height)
    && isDesktopBrowser(userAgent);
}

/** Whether this page is already inside the preview frame. */
export function inPreviewFrame(win) {
  try { return win.name === PREVIEW_FRAME_NAME && win.parent !== win; } catch { return false; }
}

/** The largest scale at which the whole design fits the window. */
export function previewScale(resolution, win) {
  const scale = Math.min(win.width / resolution.width, win.height / resolution.height);
  return usable(scale) ? scale : 1;
}

/** A panel tree without the panels bound to a room's sessions (`props.location`). */
function withoutRoomPanels(node) {
  if (!Array.isArray(node?.children)) return node;
  return {
    ...node,
    children: node.children.filter((child) => !child?.props?.location).map(withoutRoomPanels),
  };
}

/** The screen's config with everything that makes it a device, or part of a room, taken off. */
export function previewConfig(config) {
  return {
    ...config,
    room: null,
    websocket: {
      ...config.websocket,
      commands: false,
      publishState: false,
      guardrails: { ...config.websocket?.guardrails, device: null },
    },
    layout: withoutRoomPanels(config.layout),
  };
}

/** Writes that only ask a question, or sign this browser in. */
const ASKS = [/^\/api\/v1\/auth\//, /^\/api\/v1\/media-source\/check$/, /^\/api\/v1\/content\/compose$/];
/** Records made in the background: dropped without an error, since nobody asked for them. */
const RECORDS = [
  /^\/api\/v1\/play\/log$/, /^\/api\/v1\/list\/menu-log$/,
  /^\/api\/v1\/playback\/outcomes$/, /^\/api\/v1\/trigger\/side-effect$/,
];

/** What a preview does with a request: `send` it, `drop` it, or `refuse` it. */
export function previewVerdict(method, pathname) {
  if (/^(GET|HEAD|OPTIONS)$/i.test(method || 'GET')) return 'send';
  if (ASKS.some((path) => path.test(pathname))) return 'send';
  return RECORDS.some((path) => path.test(pathname)) ? 'drop' : 'refuse';
}

/**
 * Make this window's API requests read-only. Wraps the frame's own `fetch`, so it
 * covers every caller in the preview and no other page.
 * @returns {() => void} undo
 */
export function makeReadOnly(win, { onBlocked } = {}) {
  const send = win.fetch;
  win.fetch = (input, init) => {
    const isRequest = typeof input === 'object' && input !== null && 'method' in input;
    const method = init?.method ?? (isRequest ? input.method : 'GET');
    const url = new URL(isRequest ? input.url : String(input), win.location.href);
    const api = url.origin === win.location.origin && url.pathname.startsWith('/api/');
    const verdict = api ? previewVerdict(method, url.pathname) : 'send';
    if (verdict === 'send') return send.call(win, input, init);
    onBlocked?.({ method, path: url.pathname, verdict });
    if (verdict === 'drop') return Promise.resolve(new Response(null, { status: 204 }));
    return Promise.resolve(new Response(
      JSON.stringify({ error: 'This is a preview, so nothing was sent.', code: 'SCREEN_PREVIEW' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } },
    ));
  };
  return () => { win.fetch = send; };
}
