/**
 * The part of the demo's fence (demoFence.mjs) that runs in the page. The
 * server writes it into each HTML page of a demo, ahead of every other script.
 *
 * It works on the browser's own functions because many parts of the app call
 * them directly, and because an ordinary household's pages then stay the same
 * files. It does three things:
 *   - sends the page's household id with each request and WebSocket to the station;
 *   - gives each household its own part of the browser's storage, so whatever an
 *     earlier page saved to send later is never found again;
 *   - reloads the page once the station says that the demo was started again.
 */
export const DEMO_HEADER = 'X-Dayside-Demo';
export const DEMO_QUERY = 'dayside-demo';

/** Runs in the browser as text, so it can use nothing from outside itself. */
export function demoPage(window, { id, header, query, reload = () => window.location.reload() }) {
  const { location, URL } = window;
  const LAST = 'demo:last';
  const RELOADS = 'demo:reloads';
  const MARK = 'demo:' + id + ':';
  /** The sign-in, and which machine this is. A retake keeps both. */
  const KEPT = ['ds_token', 'ds_device_id', 'dayside_client_id', 'dayside.log.deviceId', 'ds_screen_name',
    'ds_hardware_keyboard', 'piano.kioskDeviceId', 'piano-kiosk-midi-input-id', 'fitness.fleetDeviceId'];

  // ---- storage ----
  const storage = window.Storage.prototype;
  const { getItem, setItem, removeItem, key: keyAt } = storage;
  const countOf = Object.getOwnPropertyDescriptor(storage, 'length').get;
  const everyKey = (store) => Array.from({ length: countOf.call(store) }, (_, index) => keyAt.call(store, index));
  const ownKeys = (store) => everyKey(store).filter((key) => key.startsWith(MARK)).map((key) => key.slice(MARK.length));
  storage.getItem = function (key) { return getItem.call(this, MARK + key); };
  storage.setItem = function (key, value) { setItem.call(this, MARK + key, value); };
  storage.removeItem = function (key) { removeItem.call(this, MARK + key); };
  storage.clear = function () { for (const key of ownKeys(this)) removeItem.call(this, MARK + key); };
  storage.key = function (index) { return ownKeys(this)[index] ?? null; };
  Object.defineProperty(storage, 'length', { configurable: true, enumerable: true, get() { return ownKeys(this).length; } });
  const changedKey = Object.getOwnPropertyDescriptor(window.StorageEvent.prototype, 'key').get;
  Object.defineProperty(window.StorageEvent.prototype, 'key', { configurable: true, enumerable: true,
    get() { const key = changedKey.call(this); return key && key.startsWith(MARK) ? key.slice(MARK.length) : key; } });

  try {
    const local = window.localStorage;
    const last = getItem.call(local, LAST);
    if (last !== id) {
      for (const key of KEPT) {
        const value = getItem.call(local, (last ? 'demo:' + last + ':' : '') + key);
        if (value !== null) setItem.call(local, MARK + key, value);
      }
      setItem.call(local, LAST, id);
    }
    // What earlier demo households left. Keys without a mark belong to somebody else.
    for (const store of [local, window.sessionStorage]) {
      for (const key of everyKey(store)) {
        if (/^demo:[0-9a-f]{32}:/.test(key) && !key.startsWith(MARK)) removeItem.call(store, key);
      }
    }
  } catch { /* storage is off or full */ }

  if (window.IDBFactory) {
    const { open, deleteDatabase } = window.IDBFactory.prototype;
    window.IDBFactory.prototype.open = function (name, version) { return open.call(this, MARK + name, version); };
    window.IDBFactory.prototype.deleteDatabase = function (name) { return deleteDatabase.call(this, MARK + name); };
    try {
      window.indexedDB.databases().then((all) => {
        for (const { name } of all) if (/^demo:[0-9a-f]{32}:/.test(name) && !name.startsWith(MARK)) deleteDatabase.call(window.indexedDB, name);
      }).catch(() => {});
    } catch { /* an older browser: the old databases stay, unread */ }
  }

  // ---- reloading ----
  let leaving = false;
  // First on the page, so no "leave this page?" question can keep a screen here.
  window.addEventListener('beforeunload', (event) => { if (leaving) event.stopImmediatePropagation(); }, true);
  function restarted() {
    if (leaving) return;
    leaving = true;
    try {
      const recent = JSON.parse(getItem.call(window.sessionStorage, RELOADS) || '[]').filter((at) => Math.abs(Date.now() - at) < 60000);
      if (recent.length < 3) {
        setItem.call(window.sessionStorage, RELOADS, JSON.stringify([...recent, Date.now()]));
        reload();
        return;
      }
    } catch { /* cannot count, so do not hurry */ }
    // Reloading has not helped. Say so, and try once a minute.
    const bar = window.document.createElement('button');
    bar.textContent = 'The demo was started again. Tap to reload.';
    bar.style.cssText = 'position:fixed;inset:0 0 auto;z-index:2147483647;padding:16px;border:0;background:#f5c518;color:#111;font:16px sans-serif';
    bar.addEventListener('click', () => reload());
    (window.document.body || window.document.documentElement).appendChild(bar);
    window.setTimeout(reload, 60000);
  }

  // ---- requests ----
  const addressOf = (input, base) => { try { return new URL(input && input.url !== undefined ? input.url : String(input), base); } catch { return null; } };
  const toStation = (address) => address !== null && address.origin === location.origin;
  const withId = (address) => { address.search += (address.search ? '&' : '?') + query + '=' + id; return address.href; };

  const { fetch } = window;
  window.fetch = async function (input, init) {
    if (!toStation(addressOf(input, location.href))) return fetch.call(window, input, init);
    const headers = new window.Headers((init && init.headers) || (input && input.headers) || undefined);
    headers.set(header, id);
    const response = await fetch.call(window, input, { ...init, headers });
    if (response.status === 409 && response.headers.has(header)) restarted();
    return response;
  };

  const { open: openRequest, send } = window.XMLHttpRequest.prototype;
  const ours = new WeakSet();
  window.XMLHttpRequest.prototype.open = function (method, input, ...rest) {
    if (toStation(addressOf(input, location.href))) ours.add(this); else ours.delete(this);
    return openRequest.call(this, method, input, ...rest);
  };
  window.XMLHttpRequest.prototype.send = function (body) {
    if (ours.has(this)) {
      this.setRequestHeader(header, id);
      this.addEventListener('load', () => { if (this.status === 409 && this.getResponseHeader(header)) restarted(); }, { once: true });
    }
    return send.call(this, body);
  };

  const { sendBeacon } = window.Navigator.prototype;
  if (sendBeacon) {
    window.Navigator.prototype.sendBeacon = function (input, data) {
      const address = addressOf(input, location.href);
      return sendBeacon.call(this, toStation(address) ? withId(address) : input, data);
    };
  }

  const Socket = window.WebSocket;
  window.WebSocket = class WebSocket extends Socket {
    constructor(input, protocols = []) {
      const address = addressOf(input, location.href.replace(/^http/, 'ws'));
      const isOurs = address !== null && address.host === location.host;
      super(isOurs ? withId(address) : input, protocols);
      if (!isOurs) return;
      let opened = false;
      this.addEventListener('open', () => { opened = true; });
      // The browser does not say why a WebSocket was refused. A request does.
      this.addEventListener('close', () => { if (!opened) window.fetch('/healthz', { cache: 'no-store' }).catch(() => {}); });
    }
  };
}

export const demoPageScript = (id) => `<script>(${demoPage})(window,${JSON.stringify({ id, header: DEMO_HEADER, query: DEMO_QUERY })})</script>`;
