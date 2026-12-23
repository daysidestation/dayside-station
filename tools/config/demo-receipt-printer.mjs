#!/usr/bin/env node
/**
 * Stands in for the household's receipt printer: it accepts every job, says it
 * is online with paper loaded, and prints nothing. Without it the bank can't
 * sell a treat, because a treat is paid for with a printed voucher.
 *
 * Only the demo image contains it, and it listens only inside the container.
 */
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** ESC/POS "real-time status": the printer answers one byte to `10 04 n`, n from 1 to 4. */
const ASK = [0x10, 0x04];
/** The two bits that are always set, and none of the trouble bits. */
const ALL_WELL = 0x12;

export function createReceiptPrinter() {
  return net.createServer((socket) => {
    socket.on('error', () => {}); // the app hung up
    socket.on('data', (bytes) => {
      for (let i = bytes.indexOf(Buffer.from(ASK)); i >= 0; i = bytes.indexOf(Buffer.from(ASK), i + 2)) {
        if (bytes[i + 2] >= 1 && bytes[i + 2] <= 4) socket.write(Buffer.from([ALL_WELL]));
      }
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createReceiptPrinter().listen(9100, '127.0.0.1');
}
