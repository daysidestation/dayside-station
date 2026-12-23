import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';

/**
 * Hands one request to a request handler in this process, with no connection. The
 * handler sees an ordinary local request; the answer comes back as status and body.
 */
export function requestInProcess(handler, { method = 'POST', path, headers = {}, body }) {
  const payload = Buffer.from(body === undefined ? '' : JSON.stringify(body));
  const socket = new Socket();
  Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' });
  const req = Object.assign(new IncomingMessage(socket), { method, url: path, httpVersion: '1.1', httpVersionMajor: 1, httpVersionMinor: 1,
    headers: { host: '127.0.0.1', 'content-type': 'application/json', 'content-length': String(payload.length),
      ...Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), String(value)])) } });
  req.push(payload);
  req.push(null);
  req.complete = true;
  return new Promise((resolve, reject) => {
    const res = new ServerResponse(req);
    const parts = [];
    const keep = (part, encoding) => { if (part && typeof part !== 'function') parts.push(Buffer.from(part, typeof encoding === 'string' ? encoding : undefined)); };
    res.write = (part, encoding) => { keep(part, encoding); return true; };
    res.end = (part, encoding) => {
      keep(part, encoding);
      if (!res.headersSent) res.writeHead(res.statusCode);
      const text = Buffer.concat(parts).toString('utf8');
      let value = text;
      try { value = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
      res.emit('finish');
      resolve({ status: res.statusCode, body: value });
      return res;
    };
    handler(req, res, error => (error ? reject(error) : resolve({ status: 404, body: null })));
  });
}
