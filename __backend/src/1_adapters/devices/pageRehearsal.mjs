/**
 * What runs in every frame of a rehearsed page on an Android screen, before the frame's own code. The app itself stops
 * what is sent over HTTP and what the page asks of it (Rehearsal.java). This stops what the app cannot see: live
 * messages, and sound. It also keeps the page's mistakes, and stops HTTP once more, because a page that is leaving can
 * still send. It stays within what an old WebView knows.
 *
 * `answers` is the paths with made-up answers: those requests go on, and the app answers them.
 */
function rehearse(answers) {
  const stopped = window.__daysideStopped = [], errors = window.__daysideErrors = [];
  const stop = what => { if (stopped.indexOf(what) < 0 && stopped.length < 50) stopped.push(what); };
  window.addEventListener('error', event => { if (event.message && errors.length < 20) errors.push(event.message); });

  const live = WebSocket.prototype.send;
  const needed = (data) => {
    try { const said = JSON.parse(data); return said.type === 'ping' || (said.type === 'bus_command' && ['subscribe', 'unsubscribe'].indexOf(said.action) >= 0); } catch (_error) { return false; }
  };
  WebSocket.prototype.send = function (data) {
    if (needed(data)) return live.call(this, data);
    let kind = 'other';
    try { const said = JSON.parse(data); kind = String(said.topic || said.type || 'other').slice(0, 60); } catch (_error) { /* not in words */ }
    return stop('LIVE ' + kind);
  };

  const stops = (method, url) => {
    if (/^(GET|HEAD|OPTIONS)$/i.test(method || 'GET')) return false;
    let at = null;
    try { at = new URL(url, location.href); } catch (_error) { /* the page's own mistake */ }
    if (at && (answers.indexOf(at.pathname) >= 0 || answers.indexOf(at.pathname + at.search) >= 0)) return false;
    stop(String(method).toUpperCase() + ' ' + (at ? at.pathname : 'other'));
    return true;
  };
  if (window.fetch) {
    const real = window.fetch;
    window.fetch = function (what, how) {
      const asked = what && typeof what === 'object' && 'url' in what ? what : null;
      return stops((how && how.method) || (asked && asked.method), asked ? asked.url : what) ? Promise.reject(new TypeError('Stopped: this page is only looked at')) : real.apply(window, arguments);
    };
  }
  const open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) { this.__daysideAsks = [method, url]; return open.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () {
    if (!this.__daysideAsks || !stops(this.__daysideAsks[0], this.__daysideAsks[1])) return send.apply(this, arguments);
    setTimeout(() => { this.dispatchEvent(new Event('error')); this.dispatchEvent(new Event('loadend')); }, 0);
    return undefined;
  };
  if (navigator.sendBeacon) navigator.sendBeacon = url => { stops('POST', url); return true; };

  const media = HTMLMediaElement.prototype, muted = Object.getOwnPropertyDescriptor(media, 'muted'), play = media.play;
  const hush = el => muted.set.call(el, true);
  // The page is told what it asked for, and nothing sounds.
  Object.defineProperty(media, 'muted', { configurable: true, enumerable: true,
    get() { return Boolean(this.__daysideMuted); }, set(value) { this.__daysideMuted = Boolean(value); hush(this); } });
  // One that starts by itself and was never put in the page tells the page nothing when it plays.
  const auto = Object.getOwnPropertyDescriptor(media, 'autoplay');
  Object.defineProperty(media, 'autoplay', { configurable: true, enumerable: true,
    get() { return auto.get.call(this); }, set(value) { hush(this); auto.set.call(this, value); } });
  media.play = function () { hush(this); return play.apply(this, arguments); };
  document.addEventListener('play', event => { if (event.target instanceof HTMLMediaElement) hush(event.target); }, true);
  if (window.AudioNode && window.AudioDestinationNode) {
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (to, output) {
      if (!(to instanceof AudioDestinationNode)) return connect.apply(this, arguments);
      let gate = to.__daysideGate;
      if (!gate) {
        gate = to.__daysideGate = to.context.createGain();
        gate.gain.value = 0;
        connect.call(gate, to);
      }
      connect.call(this, gate, output || 0);
      return to;
    };
  }
  if (window.speechSynthesis) window.speechSynthesis.speak = said => { stop('SPEECH'); setTimeout(() => said.dispatchEvent(new Event('end')), 0); };
}

export const rehearsalScript = (answers = {}) => `(${rehearse.toString()})(${JSON.stringify(Object.keys(answers))})`;

/** Waits until the page's pictures are in and nothing has changed for a moment, then says what it tried to send. */
function settle() {
  return new Promise((done) => {
    const end = Date.now() + 8000;
    let last = Date.now();
    const seen = new MutationObserver(() => { last = Date.now(); });
    seen.observe(document, { subtree: true, childList: true, characterData: true });
    const look = () => {
      const waiting = Array.from(document.images).some(image => !image.complete && image.loading !== 'lazy');
      const still = Date.now() - last > 700 && !waiting;
      if (still || Date.now() > end) { seen.disconnect(); return done({ settled: still, stopped: window.__daysideStopped || null }); }
      return setTimeout(look, 100);
    };
    look();
  });
}
export const settleScript = () => `(${settle.toString()})()`;
