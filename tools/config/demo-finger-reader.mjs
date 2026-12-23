#!/usr/bin/env node
/**
 * Stands in for the fingerprint reader, which a demo visitor doesn't have.
 *
 * When the bank asks somebody by name for their finger, this "touches" the
 * reader for them a moment later: it sends the same message a real reader
 * sends, and the server decides what that touch may do. It never answers a
 * request that is open to anyone, because it can't know who is standing there.
 *
 * Only the demo image contains it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const INTENTS = 'household/apps/economy/market/state/intents.yml';
const LOOK_EVERY_MS = 1000;
/** Long enough to read "put your finger on the scanner". */
const TOUCH_AFTER_MS = 2500;
/** A grown-up has to touch twice, so an unanswered request is touched again. */
const TOUCH_AGAIN_MS = 2000;

/** Who is being waited for, by name, and has been for long enough. */
export function fingersWanted(intents, nowMs) {
  return Object.values(intents ?? {})
    .filter((intent) => intent.state === 'open'
      && Date.parse(intent.expiresAt) > nowMs
      && nowMs - Date.parse(intent.createdAt) >= TOUCH_AFTER_MS)
    .map((intent) => ({ id: intent.id, person: intent.parties.find((party) => !(intent.confirmed ?? []).includes(party)) }))
    .filter(({ person }) => person && person !== '*');
}

export function touch(uuid) {
  return { topic: 'biometric.scan', modality: 'fingerprint', matched: true, uuid };
}

function readYaml(file) {
  try { return parse(fs.readFileSync(file, 'utf8')) ?? {}; } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

function enrolledFinger(dataDir, person) {
  if (!/^[a-z0-9-]+$/.test(person)) return null;
  return readYaml(path.join(dataDir, 'users', person, 'profile.yml')).identities?.fingerprints?.[0]?.id ?? null;
}

export function startReader({ dataDir, url, WebSocketClass = WebSocket, now = Date.now, log = console.log }) {
  if (!fs.existsSync(path.join(dataDir, 'demo-seed.marker'))) throw new Error('This is not a demo household.');
  let socket = null;
  const touchedAt = new Map();
  const look = () => {
    if (!socket || socket.readyState > 1) {
      const opened = new WebSocketClass(url);
      // The server is still starting: try again at the next look. A refused
      // socket keeps saying "connecting", so it has to be let go here.
      const letGo = () => { if (socket === opened) socket = null; };
      opened.addEventListener('error', letGo);
      opened.addEventListener('close', letGo);
      socket = opened;
      return;
    }
    if (socket.readyState !== 1) return;
    let wanted;
    try { wanted = fingersWanted(readYaml(path.join(dataDir, INTENTS)), now()); } catch { return; } // read mid-write
    for (const { id, person } of wanted) {
      if (now() - (touchedAt.get(id) ?? 0) < TOUCH_AGAIN_MS) continue;
      const uuid = enrolledFinger(dataDir, person);
      if (!uuid) continue;
      touchedAt.set(id, now());
      socket.send(JSON.stringify(touch(uuid)));
      log(`[Demo] Touched the reader for ${person}.`);
    }
    for (const [id, at] of touchedAt) if (now() - at > 600_000) touchedAt.delete(id);
  };
  const timer = setInterval(look, LOOK_EVERY_MS);
  return { look, stop() { clearInterval(timer); socket?.close?.(); } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startReader({ dataDir: process.argv[2] ?? 'data', url: process.argv[3] ?? 'ws://localhost:3111/ws' });
}
