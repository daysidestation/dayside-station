import { request } from 'node:http';

/** One JSON call. `host` is the household's address; the connection stays on this machine. */
export function call(base, { method = 'GET', path, token, body, host, headers = {} }) {
  const url = new URL(path, base);
  const text = body === undefined ? null : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers: { ...headers, ...(host && { Host: host }), ...(token && { Authorization: 'Bearer ' + token }),
      ...(text !== null && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) }) } }, res => {
      let answer = '';
      res.setEncoding('utf8').on('data', part => { answer += part; }).on('end', () => {
        let value = answer;
        try { value = answer ? JSON.parse(answer) : null; } catch { /* not JSON */ }
        resolve({ status: res.statusCode, body: value, headers: res.headers });
      });
    });
    req.once('error', reject);
    req.end(text ?? undefined);
  });
}

/** Drives one test installation: its harness with a run token, its app as a persona. */
export function harnessClient({ url, host, harnessUrl }) {
  const harness = (token, method, operation, input) => {
    const query = method === 'GET' && input ? '?' + new URLSearchParams(input) : '';
    return call(harnessUrl, { method, token, path: '/v1/' + operation + query, ...(method !== 'GET' && { body: input ?? {} }) });
  };
  return {
    async ready() {
      try {
        const [app, control] = await Promise.all([call(url, { path: '/api/v1/health/live', host }), call(harnessUrl, { path: '/v1/run' })]);
        return app.status === 200 && control.status === 401;
      } catch { return false; }
    },
    app: (path, options = {}) => call(url, { path, host, ...options }),
    run: token => ({
      call: (method, operation, input) => harness(token, method, operation, input),
      clock: input => harness(token, input ? 'POST' : 'GET', 'clock', input),
      persona: (personId, options) => harness(token, 'POST', 'personas', { personId, ...options }),
      /** A message from outside, such as a chat bot's, at this household's address. */
      webhook: input => harness(token, 'POST', 'inject', { ...input, kind: 'webhook', headers: { ...input.headers, host } }),
      /** Playwright pages keep their own clock. This sets it to the installation's. */
      async followBrowserClock(page) {
        const { body } = await harness(token, 'GET', 'clock');
        await (body.frozen ? page.clock.setFixedTime(body.now) : page.clock.install({ time: body.now }));
      },
    }),
  };
}
