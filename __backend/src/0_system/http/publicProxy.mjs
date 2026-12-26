/**
 * A proxy, on this computer only, for a program that follows links by itself (yt-dlp, ffmpeg).
 *
 * What such a program is given can be checked, but not where a page, a redirect or a playlist then sends it.
 * Through here every connection it makes is looked up first and refused when it leads into the household
 * network. It connects to the address that was checked, so a name cannot answer differently a moment later.
 */
import http from 'node:http';
import net from 'node:net';
import { publicAddress } from './publicUrl.mjs';

const IDLE_MS = 30_000;

/**
 * @param {{ allowHosts?: string[], address?: typeof publicAddress }} [options]
 * @returns {() => Promise<string>} answers the proxy's address, starting it the first time
 */
export function publicProxy({ allowHosts = [], address = publicAddress } = {}) {
  const connect = async (hostname, port) => net.connect({ host: await address(hostname.replace(/^\[|\]$/g, ''), { allowHosts }), port });
  let started = null;

  const start = () => new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const refuse = () => { if (res.headersSent) res.destroy(); else res.writeHead(403).end(); };
      try {
        const url = new URL(req.url);
        if (url.protocol !== 'http:') { refuse(); return; }
        const host = await address(url.hostname.replace(/^\[|\]$/g, ''), { allowHosts });
        const { 'proxy-connection': _, ...headers } = req.headers;
        const onward = http.request({ host, port: url.port || 80, method: req.method, path: url.pathname + url.search, headers: { ...headers, host: url.host }, timeout: IDLE_MS }, (answer) => {
          res.writeHead(answer.statusCode, answer.headers);
          answer.pipe(res);
        });
        onward.on('error', refuse).on('timeout', () => onward.destroy());
        res.on('close', () => onward.destroy());
        req.pipe(onward);
      } catch { refuse(); }
    });
    server.on('connect', async (req, client, head) => {
      client.on('error', () => client.destroy());
      try {
        const { hostname, port } = new URL(`http://${req.url}`);
        const onward = await connect(hostname, Number(port || 80));
        const end = () => { onward.destroy(); client.destroy(); };
        onward.setTimeout(IDLE_MS, end).on('error', end).on('close', end);
        client.on('close', end);
        onward.once('connect', () => {
          client.write('HTTP/1.1 200 OK\r\n\r\n');
          if (head.length) onward.write(head);
          onward.pipe(client).pipe(onward);
        });
      } catch { client.end('HTTP/1.1 403 Forbidden\r\n\r\n'); }
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.unref(); resolve(`http://127.0.0.1:${server.address().port}`); });
  });
  return () => (started ??= start().catch((error) => { started = null; throw error; }));
}
