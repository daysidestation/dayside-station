// The 32×32 copy of a picture that its color is read from. Decoding a full-size
// JPEG in JavaScript takes seconds (3.6 s measured on 2026-12-30), so a worker does
// it and the station keeps answering. One worker serves every picture; it closes
// after a minute without work, and its memory goes with it.
import { Worker } from 'node:worker_threads';
import { Jimp } from 'jimp';

const IDLE_MS = 60_000;
const TIMEOUT_MS = 60_000;
let current = null;

function start() {
  const worker = new Worker(new URL('./smallPictureWorker.mjs', import.meta.url));
  const own = { worker, waiting: new Map(), nextId: 1, idle: null };
  const close = (error) => {
    if (current === own) current = null;
    clearTimeout(own.idle);
    for (const { reject, timer } of own.waiting.values()) { clearTimeout(timer); reject(error); }
    own.waiting.clear();
  };
  own.stop = (error) => { close(error); worker.terminate(); };
  worker.on('message', ({ id, error, width, height, data }) => {
    const entry = own.waiting.get(id);
    if (!entry) return;
    own.waiting.delete(id);
    clearTimeout(entry.timer);
    if (!own.waiting.size) own.idle = setTimeout(() => own.stop(new Error('Picture reader closed')), IDLE_MS).unref();
    if (error) entry.reject(new Error(error));
    else entry.resolve(new Jimp({ width, height, data: Buffer.from(data) }));
  });
  worker.on('error', close);
  worker.on('exit', () => close(new Error('Picture reader stopped')));
  worker.unref();
  return own;
}

/** @param {string|Uint8Array} source a file path, or the picture's bytes */
export function readSmallPicture(source) {
  current ??= start();
  const own = current;
  clearTimeout(own.idle);
  return new Promise((resolve, reject) => {
    const id = own.nextId++;
    const timer = setTimeout(() => own.stop(new Error('Picture took too long to decode')), TIMEOUT_MS);
    own.waiting.set(id, { resolve, reject, timer });
    own.worker.postMessage({ id, source });
  });
}
