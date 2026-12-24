import { readBinaryFromPath } from '#system/utils/FileIO.mjs';
import { createServer } from 'node:https';
import { join } from 'node:path';

const FORWARDED = /^(?:forwarded|x-forwarded-.*|x-real-ip)$/;
const RELOAD_MS = 3_600_000;

/**
 * HTTPS on the server itself, for when the reverse proxy is down.
 *
 * It serves the same requests and sockets as `server`, with the certificate the
 * proxy uses, read again every hour because it is renewed. Null when no
 * certificate folder is set. A door that cannot open never stops the server.
 * __docs/reference/core/finding-the-station.md
 */
export function openSecondDoor({ server, directory, port = 3443, host = '0.0.0.0', logger, read = readBinaryFromPath }) {
  if (!directory) return null;
  const certificate = () => ({ cert: read(join(directory, 'fullchain.pem')), key: read(join(directory, 'privkey.pem')) });
  let door;
  try {
    door = createServer(certificate());
  } catch (error) {
    logger.warn('server.second_door.not_opened', { code: error.code ?? 'invalid_certificate' });
    return null;
  }
  // No proxy stands in front of this door, so nothing may claim to come from one.
  const direct = req => {
    for (const name of Object.keys(req.headers)) if (FORWARDED.test(name)) delete req.headers[name];
    return req;
  };
  door.on('request', (req, res) => server.emit('request', direct(req), res));
  door.on('upgrade', (req, socket, head) => {
    if (!server.emit('upgrade', direct(req), socket, head)) socket.destroy();
  });
  door.on('error', error => logger.warn('server.second_door.failed', { code: error.code }));
  const reload = setInterval(() => {
    try { door.setSecureContext(certificate()); } catch (error) {
      logger.warn('server.second_door.certificate_not_reloaded', { code: error.code ?? 'invalid_certificate' });
    }
  }, RELOAD_MS);
  reload.unref();
  door.once('close', () => clearInterval(reload));
  server.once('close', () => door.close());
  door.listen(port, host, () => logger.info('server.second_door.open', { port: door.address().port }));
  return door;
}
