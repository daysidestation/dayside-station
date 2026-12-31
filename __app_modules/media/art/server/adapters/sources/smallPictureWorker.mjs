import { parentPort } from 'node:worker_threads';
import { Jimp } from 'jimp';

parentPort.on('message', async ({ id, source }) => {
  try {
    const image = await Jimp.read(typeof source === 'string' ? source : Buffer.from(source));
    image.resize({ w: 32, h: 32 });
    parentPort.postMessage({ id, width: 32, height: 32, data: new Uint8Array(image.bitmap.data) });
  } catch (error) {
    parentPort.postMessage({ id, error: error?.message || String(error) });
  }
});
