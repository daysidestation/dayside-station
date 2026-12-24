export const recordingDisplayPage = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Recording display</title>
<link rel="stylesheet" href="/display.css">
<script src="/display.js" defer></script>
<main>
  <form id="connect" autocomplete="off">
    <label for="access-code">Display access code</label>
    <input id="access-code" type="text" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" required>
    <button>Connect display</button>
    <p id="status" role="status"></p>
  </form>
  <section id="ride" aria-label="Recording workout" hidden>
    <header>
      <p id="playback-state"></p>
      <h1 id="ride-title"></h1>
    </header>
    <div class="readings">
      <div><span>Elapsed</span><strong id="elapsed"></strong><small id="duration"></small></div>
      <div><span>Heart rate</span><strong id="heart-rate"></strong><small>bpm</small></div>
      <div><span>Cadence</span><strong id="cadence"></strong><small>rpm</small></div>
    </div>
    <progress id="progress" aria-label="Workout progress"></progress>
  </section>
</main>
</html>`;

export const recordingDisplayStyle = `
:root { color-scheme: dark; color: #f6f9f9; background: #070b0d; font-family: system-ui, sans-serif; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { min-width: 260px; margin: 0; }
main { min-height: 100svh; display: grid; align-items: center; justify-items: center; padding: clamp(1rem, 6vw, 7rem); }
#connect { display: grid; gap: .75rem; width: min(100%, 26rem); color: #c4d0d2; }
input, button { font: inherit; padding: .75rem; border: 1px solid #627276; border-radius: .4rem; }
button { background: #b9f5d1; color: #0a2117; font-weight: 700; cursor: pointer; }
#status { margin: 0; min-height: 1.5em; }
#ride { width: min(100%, 105rem); }
header { border-bottom: 1px solid #395154; padding-bottom: clamp(1rem, 3vw, 3.5rem); }
#playback-state { color: #b9f5d1; font-size: clamp(1rem, 2.3vw, 2rem); font-weight: 700; margin: 0 0 .5em; }
h1 { margin: 0; font-size: clamp(1.6rem, 4.5vw, 5rem); line-height: 1.1; text-wrap: balance; overflow-wrap: anywhere; }
.readings { display: grid; grid-template-columns: 1.25fr 1fr 1fr; gap: clamp(.5rem, 3vw, 3rem); padding: clamp(1.25rem, 5vw, 5rem) 0; }
.readings div { display: grid; align-content: start; border-left: .2rem solid #395154; padding-left: clamp(.5rem, 2vw, 2.5rem); }
.readings span, small { color: #c4d0d2; font-size: clamp(.8rem, 2vw, 2rem); }
strong { font-variant-numeric: tabular-nums; font-size: clamp(1.6rem, 8vw, 9rem); line-height: 1.1; }
progress { accent-color: #b9f5d1; width: 100%; height: clamp(.5rem, 2vw, 1.2rem); }
@media (max-width: 450px) { .readings { grid-template-columns: 1fr 1fr; } .readings div:first-child { grid-column: 1 / -1; } }
`;

function runDisplay() {
  const byId = id => document.getElementById(id);
  const form = byId('connect');
  const access = byId('access-code');
  const status = byId('status');
  const ride = byId('ride');
  const button = form.querySelector('button');
  const clearable = ['ride-title', 'playback-state', 'elapsed', 'duration', 'heart-rate', 'cadence'];
  let session;
  let pollTimer;
  let expiryTimer;
  let pageEpoch = 0;

  function neutral() {
    ride.hidden = true;
    for (const id of clearable) byId(id).textContent = '';
    byId('progress').value = 0;
  }

  async function call(method, payload, keepalive = false) {
    const response = await fetch('/display/' + method, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      cache: 'no-store', credentials: 'omit', keepalive,
    });
    if (!response.ok) throw new Error('Display unavailable');
    return response.json();
  }

  function detach(message = '') {
    if (session) void call('detach', session, true).catch(() => {});
    session = undefined;
    clearTimeout(pollTimer);
    clearTimeout(expiryTimer);
    neutral();
    form.hidden = false;
    status.textContent = message;
  }

  function formatTime(seconds) {
    return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
  }

  function render(state) {
    if (!state.program) return neutral();
    const elapsed = Math.floor(state.elapsedMs / 1000);
    byId('ride-title').textContent = state.program.title;
    byId('playback-state').textContent = { playing: 'Playing', paused: 'Paused', complete: 'Complete' }[state.playback];
    byId('elapsed').textContent = formatTime(elapsed);
    byId('duration').textContent = 'of ' + formatTime(state.program.durationSeconds);
    byId('heart-rate').textContent = state.metrics.bpm ?? '—';
    byId('cadence').textContent = state.metrics.rpm ?? '—';
    const progress = byId('progress');
    progress.max = state.program.durationSeconds;
    progress.value = elapsed;
    ride.hidden = false;
  }

  async function poll() {
    const attached = session;
    if (!attached) return;
    const sentAt = performance.now();
    try {
      const state = await call('read', attached);
      if (attached !== session) return;
      const remaining = state.validForMs - (performance.now() - sentAt);
      if (state.generation !== attached.generation || !(remaining > 0)) throw new Error('Display unavailable');
      clearTimeout(expiryTimer);
      expiryTimer = setTimeout(() => detach('Display disconnected'), remaining);
      render(state);
      pollTimer = setTimeout(poll, 600);
    } catch {
      if (attached === session) detach('Display disconnected');
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    button.disabled = true;
    // Spaces, dashes and look-alike letters are how people type a code.
    const token = access.value.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
    const epoch = pageEpoch;
    access.value = '';
    status.textContent = '';
    try {
      const { sessionToken, generation, takeId } = await call('attach', { token });
      const attached = { sessionToken, generation, takeId };
      if (epoch !== pageEpoch) {
        void call('detach', attached, true).catch(() => {});
        return;
      }
      session = attached;
      form.hidden = true;
      void poll();
    } catch {
      if (epoch === pageEpoch) detach('That did not connect. Check the code and type it again.');
    } finally {
      button.disabled = false;
    }
  });
  window.addEventListener('pagehide', () => {
    pageEpoch += 1;
    access.value = '';
    detach();
  });
}

export const recordingDisplayScript = '(' + runDisplay.toString() + ')();';
