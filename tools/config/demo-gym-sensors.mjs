#!/usr/bin/env node
/**
 * Stands in for the MQTT broker of a household gym, and for the vibration
 * sensor on its punching bag: every little while somebody lands a few blows.
 * The server connects and subscribes as it does to a real broker.
 *
 * It speaks the little of MQTT 3.1.1 that takes: connect, subscribe, ping, and
 * messages without delivery receipts. Only the demo image starts it.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const BAG_TOPIC = 'demo-gym/sailor-bag';
const [CONNECT, SUBSCRIBE, PING, DISCONNECT] = [1, 8, 12, 14];
const BLOW_EVERY_MS = 700;
/** Blows in one go, then a rest until this many beats have passed. */
const BLOWS = 9;
const BEATS = 50;

/** What the sensor says on a beat, or null while the bag hangs still. */
export function bagSays(beat, random = Math.random) {
  const at = beat % BEATS;
  if (at > BLOWS) return null;
  const state = { battery: 88, linkquality: 140 };
  if (at === BLOWS) return { ...state, vibration: false, x_axis: 0, y_axis: 0, z_axis: 0 };
  // Left, right, and a harder one every third time.
  const force = (at % 3 === 2 ? 22 : 11) + random() * 6;
  const round = (value) => Math.round(value * 10) / 10;
  return { ...state, vibration: true, x_axis: round(at % 2 ? force : -force), y_axis: round(random() * 8 - 4), z_axis: round(force * 0.5) };
}

function packet(type, body) {
  const length = [];
  let left = body.length;
  do { length.push((left % 128) | (left > 127 ? 128 : 0)); left = Math.floor(left / 128); } while (left);
  return Buffer.concat([Buffer.from([type, ...length]), body]);
}
const text = (value) => { const bytes = Buffer.from(value); return Buffer.concat([Buffer.from([bytes.length >> 8, bytes.length & 255]), bytes]); };

/** The first whole packet in the bytes so far, or null while more has to come. */
function readPacket(bytes) {
  let length = 0;
  for (let at = 1; at < bytes.length && at < 5; at += 1) {
    length += (bytes[at] & 127) * 128 ** (at - 1);
    if (bytes[at] & 128) continue;
    const end = at + 1 + length;
    return end > bytes.length ? null : { type: bytes[0] >> 4, body: bytes.subarray(at + 1, end), rest: bytes.subarray(end) };
  }
  return null;
}

function topicsOf(body) {
  const topics = [];
  for (let at = 2; at + 2 < body.length;) {
    const length = body.readUInt16BE(at);
    topics.push(body.toString('utf8', at + 2, at + 2 + length));
    at += length + 3;
  }
  return topics;
}

export function startSensors({ dataDir, port = 1883, everyMs = BLOW_EVERY_MS }) {
  if (!fs.existsSync(path.join(dataDir, 'demo-seed.marker'))) throw new Error('This is not a demo household.');
  const listeners = new Map();
  const server = net.createServer((socket) => {
    let bytes = Buffer.alloc(0);
    listeners.set(socket, new Set());
    socket.on('close', () => listeners.delete(socket));
    socket.on('error', () => socket.destroy());
    socket.on('data', (more) => {
      bytes = Buffer.concat([bytes, more]);
      for (let next = readPacket(bytes); next; next = readPacket(bytes)) {
        const { type, body } = next;
        bytes = next.rest;
        if (type === CONNECT) socket.write(packet(0x20, Buffer.from([0, 0])));
        if (type === PING) socket.write(packet(0xd0, Buffer.alloc(0)));
        if (type === DISCONNECT) socket.end();
        if (type === SUBSCRIBE) {
          const topics = topicsOf(body);
          for (const topic of topics) listeners.get(socket)?.add(topic);
          socket.write(packet(0x90, Buffer.concat([body.subarray(0, 2), Buffer.alloc(topics.length)])));
        }
      }
    });
  });
  server.listen(port, '127.0.0.1');
  let beat = 0;
  const timer = setInterval(() => {
    const reading = bagSays(beat);
    beat += 1;
    if (!reading) return;
    const message = packet(0x30, Buffer.concat([text(BAG_TOPIC), Buffer.from(JSON.stringify(reading))]));
    for (const [socket, topics] of listeners) if (topics.has(BAG_TOPIC)) socket.write(message);
  }, everyMs);
  return { server, stop() { clearInterval(timer); for (const socket of listeners.keys()) socket.destroy(); server.close(); } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startSensors({ dataDir: process.argv[2] ?? 'data' });
}
