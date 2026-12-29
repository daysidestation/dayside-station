/**
 * One small picture from near the start of a video on the web, as a data address: the cover of last
 * resort. null when it cannot be had in a few seconds.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const TIMEOUT_MS = 6000;

/**
 * @param {string} url - an http(s) address
 * @param {{ proxy: string }} options - what every connection goes through: a stream's list or a redirect may lead anywhere
 */
export async function videoStill(url, { proxy, exec = run }) {
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const { stdout } = await exec('ffmpeg', [
      '-v', 'error', '-nostdin',
      // A stream's own list must not lead to a file on this computer.
      '-protocol_whitelist', 'http,https,httpproxy,tcp,tls,crypto',
      '-ss', '5', '-i', url, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '6', '-f', 'mjpeg', 'pipe:1',
    ], { timeout: TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: 512 * 1024, encoding: 'buffer',
      env: { PATH: process.env.PATH, http_proxy: proxy } });
    return stdout.length ? `data:image/jpeg;base64,${stdout.toString('base64')}` : null;
  } catch { return null; }
}
