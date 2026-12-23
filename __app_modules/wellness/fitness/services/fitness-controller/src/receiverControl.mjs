import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync, closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readdirSync, realpathSync,
  renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { createServer, request } from 'node:http';
import path from 'node:path';
import { withReceiverSocketStartup } from './receiverSocket.mjs';
import { normalizeRecordingAntCounter, sanitizeSensorEvent } from './recordingSampleProjection.mjs';

const id = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,127}$/.test(value);
const collectorId = value => id(value) && value.length <= 20;
const address = value => typeof value === 'string' && /^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(value);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const validSourceKey = value => typeof value === 'string'
  && (/^ant:[1-9][0-9]{0,4}$/.test(value) || value.startsWith('ble:') && address(value.slice(4)));
const exactAntKey = key => typeof key === 'string' && key.startsWith('ant:device:');
const validReceiverKey = key => exactAntKey(key) && validSourceKey('ant:' + key.slice(11)) && Number(key.slice(11)) <= 65535
  || /^ant:(?:0|[1-9][0-9]*)$/.test(key) || key === 'ble:hr-scan'
  || key.startsWith('ble:') && address(key.slice(4)) && key === key.toLowerCase();
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const unavailable = () => new Error('Fitness receiver control unavailable');
const privateOwned = info => Number(info.uid) === process.getuid() && (Number(info.mode) & 0o077) === 0;
const identity = info => `${info.dev}:${info.ino}`;
const fileIdentity = info => [info.dev, info.ino, info.ctimeNs].join(':');
const socketName = collector => `rx-${collector}.sock`;
const revisionsName = collector => `rx-${collector}.revisions`;
const revisionLimit = 1024 * 1024;

function controlRoot(root) {
  function checkRoot() {
    const info = lstatSync(root);
    if (!path.isAbsolute(root) || realpathSync(root) !== root || !info.isDirectory() || !privateOwned(info)) throw unavailable();
    return identity(info);
  }
  const pinned = checkRoot();
  const assertRoot = () => { if (checkRoot() !== pinned) throw unavailable(); };
  function read(name, maxBytes) {
    assertRoot();
    const filename = path.join(root, name);
    const fd = openSync(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = fstatSync(fd, { bigint: true });
      if (!info.isFile() || !privateOwned(info) || info.nlink !== 1n || info.size > BigInt(maxBytes)) throw unavailable();
      const bytes = readFileSync(fd);
      const stamp = fileIdentity(info);
      if (bytes.length > maxBytes || fileIdentity(fstatSync(fd, { bigint: true })) !== stamp
        || fileIdentity(lstatSync(filename, { bigint: true })) !== stamp) throw unavailable();
      return { bytes, identity: stamp };
    } finally {
      closeSync(fd);
    }
  }
  function socketPath(collector) {
    if (!collectorId(collector)) throw unavailable();
    assertRoot();
    return path.join(root, socketName(collector));
  }
  function sampleSocketPath() {
    assertRoot();
    return path.join(root, 'samples.sock');
  }
  function writeRevisions(collector, entries) {
    assertRoot();
    const filename = path.join(root, revisionsName(collector));
    const pending = `${filename}.${randomUUID()}`;
    try {
      writeFileSync(pending, JSON.stringify(entries), { mode: 0o600, flag: 'wx' });
      renameSync(pending, filename);
    } catch (error) {
      try { unlinkSync(pending); } catch { /* File already removed. */ }
      try { unlinkSync(filename); } catch { /* An absent revision also fails closed. */ }
      throw error;
    }
  }
  return { assertRoot, read, socketPath, sampleSocketPath, writeRevisions, list: () => { assertRoot(); return readdirSync(root); } };
}

function coversOrigin(receiverKey, originKey) {
  if (exactAntKey(receiverKey)) return originKey === 'ant:' + receiverKey.slice(11);
  return receiverKey === originKey || receiverKey.startsWith('ant:') && originKey.startsWith('ant:')
    || receiverKey === 'ble:hr-scan' && originKey.startsWith('ble:');
}

function sourceKey(source) {
  if (source?.transport === 'ant' && Number.isInteger(source.deviceId)
    && source.deviceId > 0 && source.deviceId <= 65_535) return `ant:${source.deviceId}`;
  if (source?.transport === 'ble' && address(source.address)) return `ble:${source.address.toLowerCase()}`;
  return null;
}

function parseTopology(bytes) {
  const topology = JSON.parse(bytes);
  if (topology?.version !== 1 || !object(topology.collectors) || !object(topology.sources)) throw unavailable();
  const collectors = Object.keys(topology.collectors);
  const aliases = Object.values(topology.collectors).flatMap(entries => object(entries) ? Object.entries(entries).map(([key, alias]) => validReceiverKey(key) ? alias : null) : [null]);
  if (collectors.length === 0 || collectors.length > 32 || !collectors.every(collectorId)
    || !aliases.every(id) || new Set(aliases).size !== aliases.length) throw unavailable();

  const sources = new Map();
  const physical = new Map();
  for (const [sourceId, bindings] of Object.entries(topology.sources)) {
    if (!id(sourceId) || !Array.isArray(bindings) || bindings.length === 0) throw unavailable();
    sources.set(sourceId, bindings);
    for (const binding of bindings) {
      const key = sourceKey(binding);
      if (!key || physical.has(key)) throw unavailable();
      physical.set(key, sourceId);
    }
  }
  if (sources.size === 0) throw unavailable();
  return { collectors: topology.collectors, sources, physical };
}

function readExactAntInventory(files, collector, names) {
  const inventory = JSON.parse(files.read('exact-ant-' + collector + '.json', 8_192).bytes);
  if (inventory?.version !== 1 || Object.keys(inventory).length !== 2 || !Array.isArray(inventory.sticks)
    || !inventory.sticks.length || inventory.sticks.length > 4) throw unavailable();
  const indices = new Set();
  const configured = new Set();
  for (const stick of inventory.sticks) {
    if (!object(stick) || Object.keys(stick).length !== 2 || !Number.isInteger(stick.deviceIndex)
      || stick.deviceIndex < 0 || stick.deviceIndex > 3 || indices.has(stick.deviceIndex)
      || !Array.isArray(stick.sources) || !stick.sources.length) throw unavailable();
    indices.add(stick.deviceIndex);
    for (const source of stick.sources) {
      const key = 'ant:device:' + source?.deviceId;
      if (!object(source) || Object.keys(source).length !== 2 || !Number.isInteger(source.deviceId)
        || source.deviceId < 1 || source.deviceId > 65535 || !['HR', 'CAD'].includes(source.profile)
        || configured.has(key)) throw unavailable();
      configured.add(key);
    }
  }
  const declared = Object.keys(names).filter(key => key.startsWith('ant:'));
  if (configured.size !== declared.length || declared.some(key => !configured.has(key))) throw unavailable();
  return inventory.sticks;
}

function readTopology(files) {
  return files.read('receiver-topology.json', 64 * 1024);
}

function fencedGrants(ledger) {
  if (ledger?.version !== 1 || !Array.isArray(ledger.grants)
    || !ledger.grants.every(grant => Array.isArray(grant?.sourceIds) && grant.sourceIds.every(id)
      && Array.isArray(grant.routes) && (grant.acquisition === undefined
        || ['blocked', 'acquired'].includes(grant.acquisition?.status) && id(grant.acquisition.grantId)
          && (grant.acquisition.sourceKeys === null || Array.isArray(grant.acquisition.sourceKeys)
            && grant.acquisition.sourceKeys.length > 0 && grant.acquisition.sourceKeys.every(validSourceKey))))) throw unavailable();
  return ledger.grants.filter(grant => grant.acquisition !== undefined);
}

function readHomeBoundary(ledger, key) {
  const handbacks = ledger.handbacks ?? [];
  if (!Array.isArray(handbacks)) throw unavailable();
  const boundary = handbacks.findLast(entry => {
    if (!Array.isArray(entry?.sourceKeys) || !entry.sourceKeys.every(validSourceKey) || !id(entry.id)
      || !Number.isSafeInteger(entry.releasedAt)) throw unavailable();
    return entry.sourceKeys.includes(key);
  });
  return boundary ? { homeSessionId: boundary.id, startedAt: boundary.releasedAt,
    acquisitionId: boundary.acquisitionId ?? boundary.grantId, receivers: boundary.receivers } : null;
}

function readLedgerFile(files) {
  files.read('reservations.lock', 0);
  return files.read('reservations.json', 1024 * 1024);
}

function readLedger(files) {
  return JSON.parse(readLedgerFile(files).bytes);
}

const topologyStamp = snapshot => ({ digest: sha256(snapshot.bytes), identity: snapshot.identity });

function assertStampedTopology(files, expected) {
  const snapshot = readTopology(files);
  if (snapshot.identity !== expected?.identity || sha256(snapshot.bytes) !== expected.digest) throw unavailable();
  return snapshot;
}

function mappedSourceKeys(topology, sourceIds) {
  return sourceIds.flatMap(sourceId => {
    const bindings = topology.sources.get(sourceId);
    if (!bindings) throw unavailable();
    return bindings.map(sourceKey);
  });
}

function configuredReceivers(topology, key) {
  return Object.values(topology.collectors).flatMap(entries => Object.entries(entries)
    .filter(([listener]) => coversOrigin(listener, key)).map(([, receiverId]) => receiverId));
}

const collectorRoster = topology => JSON.stringify(Object.entries(topology.collectors)
  .map(([collector, listeners]) => [collector, Object.entries(listeners).sort()]).sort());

async function readJson(stream, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > maxBytes) throw unavailable();
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks));
}

/** One isolated same-UID Unix listener, with no command that can create or clear a fence. */
export function createFitnessReceiverControl({ root, collectorId: collector, recordingSamples, now = Date.now }) {
  const files = controlRoot(root);
  const samples = recordingSamples ?? createRecordingSampleSender(files);
  const pinned = readTopology(files);
  const topology = parseTopology(pinned.bytes);
  const topologyDigest = sha256(pinned.bytes);
  if (!collectorId(collector) || !Object.hasOwn(topology.collectors, collector)) throw unavailable();
  const names = topology.collectors[collector];
  const bindings = new Map();
  const discarded = new Map();
  const sourceRevisions = new Map([...topology.sources.keys()].map(sourceId => [sourceId, randomUUID()]));
  function publishRevisions() {
    if (server.listening) files.writeRevisions(collector, Object.fromEntries(sourceRevisions));
  }

  function updateRevisions(receiverKey, changedOrigin) {
    for (const [sourceId, sources] of topology.sources) {
      if (sources.map(sourceKey).some(key => coversOrigin(receiverKey, key) && (!changedOrigin || key === changedOrigin))) {
        sourceRevisions.set(sourceId, randomUUID());
      }
    }
    publishRevisions();
  }

  function currentRegistration(binding, sources, forHandback = false) {
    // A closed exact channel may be renewed by an authorized handback. Its
    // registration remains unavailable for recording or a new reservation.
    if (binding.ready?.() === false && !(forHandback && exactAntKey(binding.key))) return null;
    if (!binding.connection) return binding.registrationId;
    const connections = sources.map(sourceKey).filter(key => coversOrigin(binding.key, key)).sort().map(binding.connection);
    if (!connections.length || connections.some(connection => !connection)) return null;
    return sha256([binding.registrationId, ...connections].join(':'));
  }
  let rejected = 0;
  const rejectSample = () => { rejected += 1; };

  function assertTopology() {
    const current = readTopology(files);
    if (current.identity !== pinned.identity || !current.bytes.equals(pinned.bytes)) throw unavailable();
  }

  function currentHomeInput(binding, key, boundary, authority) {
    const input = binding?.homeInputs.get(key);
    return Boolean(input?.current && boundary?.receivers?.includes(binding.id)
      && input.acquisitionId === boundary.acquisitionId && input.authority === authority);
  }

  function homeAdmission(origin, requireCapture = true) {
    const key = sourceKey(origin);
    if (!key) return false;
    try {
      const ledger = readLedger(files);
      const fenced = fencedGrants(ledger);
      if (fenced.length) assertStampedTopology(files, ledger.receiverTopology);
      if (fenced.some(({ acquisition }) => acquisition.sourceKeys === null || acquisition.sourceKeys.includes(key))) return false;
      const boundary = readHomeBoundary(ledger, key);
      if (!boundary) return true;
      if (origin.transport === 'ant') {
        if (!currentHomeInput(bindings.get(origin.receiverRegistration), key, boundary, origin.acquisition)) return false;
      } else if (requireCapture
        && (!Number.isSafeInteger(origin.measuredAt) || origin.measuredAt <= boundary.startedAt)) return false;
      return { homeSessionId: boundary.homeSessionId };
    } catch {
      return false;
    }
  }

  // BLE connection-status notices have no capture time. Frames on the
  // home broadcaster always use homeAdmission and require that proof.
  const allowsHome = origin => homeAdmission(origin, Object.hasOwn(origin ?? {}, 'measuredAt')) !== false;

  /** Whether any take holds sensors. An unreadable ledger counts as yes. */
  function recordingActive() {
    try { return fencedGrants(readLedger(files)).length > 0; }
    catch { return true; }
  }

  function prepareHomeInput(binding, key, acquisitionId) {
    const previous = binding.homeInputs.get(key);
    if (previous?.acquisitionId === acquisitionId) return previous.ready;
    const abort = new AbortController();
    const input = { acquisitionId, authority: Object.freeze({}), abort, current: false };
    binding.homeInputs.set(key, input);
    previous?.abort.abort();
    previous?.close?.();

    const canceled = new Promise((_resolve, reject) => {
      abort.signal.addEventListener('abort', () => reject(unavailable()), { once: true });
    });
    const timer = setTimeout(() => abort.abort(), 2_000);
    timer.unref();
    const started = Promise.resolve().then(() => {
      if (typeof binding.acquireHomeInput !== 'function') throw unavailable();
      return binding.acquireHomeInput(key, input.authority, abort.signal);
    }).then(close => {
      if (typeof close !== 'function') throw unavailable();
      if (abort.signal.aborted || binding.homeInputs.get(key) !== input) {
        close();
        throw unavailable();
      }
      input.close = close;
      input.current = true;
    });
    input.ready = Promise.race([started, canceled]).catch(error => {
      if (binding.homeInputs.get(key) === input) binding.homeInputs.delete(key);
      throw error;
    }).finally(() => clearTimeout(timer));
    return input.ready;
  }

  function registerReceiver(binding) {
    const { transport, key } = binding;
    if (!['ant', 'ble'].includes(transport) || typeof key !== 'string' || !key.startsWith(`${transport}:`)
      || !validReceiverKey(key)) throw unavailable();
    if (exactAntKey(key) && (!['heart-rate', 'cadence'].includes(binding.sensorKind)
      || typeof binding.acquireHomeInput !== 'function' || typeof binding.canRenew !== 'function')) throw unavailable();
    const registrationId = randomUUID();
    const homeInputs = new Map();
    const entry = { ...binding, id: Object.hasOwn(names, key) ? names[key] : null, registrationId, homeInputs };
    function releaseInputs() {
      const inputs = [...homeInputs.values()];
      homeInputs.clear();
      for (const input of inputs) {
        input.abort.abort();
        input.close?.();
      }
    }
    const unregister = () => {
      if (!bindings.delete(unregister)) return;
      releaseInputs();
      updateRevisions(key);
    };
    unregister.invalidate = () => {
      if (!bindings.has(unregister)) return;
      entry.registrationId = randomUUID();
      releaseInputs();
      updateRevisions(key);
    };
    unregister.changed = originKey => { if (bindings.has(unregister)) updateRevisions(key, originKey); };
    unregister.resumeHomeInputs = async () => {
      if (transport !== 'ant' || !entry.acquireHomeInput || !entry.id || !bindings.has(unregister)) return;
      const ledger = readLedger(files);
      const active = fencedGrants(ledger);
      const returned = new Set((ledger.handbacks ?? []).flatMap(receipt => receipt.sourceKeys)
        .filter(origin => coversOrigin(key, origin)));
      await Promise.allSettled([...returned].filter(origin => !active.some(({ acquisition }) =>
        acquisition.sourceKeys === null || acquisition.sourceKeys.includes(origin))).map(origin => {
        const boundary = readHomeBoundary(ledger, origin);
        if (boundary.receivers?.includes(entry.id)) return prepareHomeInput(entry, origin, boundary.acquisitionId);
      }));
    };
    bindings.set(unregister, entry);
    updateRevisions(key);
    return unregister;
  }

  // Called only from the fenced branch of the physical sample callbacks.
  function projectRecordingSample(registration, origin, readMeasurement) {
    if (typeof samples.project !== 'function' || typeof samples.accept !== 'function') return;
    try {
      const key = sourceKey(origin);
      const binding = bindings.get(registration);
      if (!binding?.id || binding.transport !== origin?.transport) return;
      if (!key || !coversOrigin(binding.key, key)) return rejectSample();

      const ledgerFile = readLedgerFile(files);
      const ledger = JSON.parse(ledgerFile.bytes);
      if (exactAntKey(binding.key)) {
        const boundary = readHomeBoundary(ledger, key);
        if ((boundary || origin.acquisition) && !currentHomeInput(binding, key, boundary, origin.acquisition)) return;
      }
      const fenced = fencedGrants(ledger);
      if (fenced.some(({ acquisition }) => acquisition.sourceKeys === null)) return;
      const matching = fenced.filter(({ acquisition }) => acquisition.sourceKeys.includes(key));
      if (matching.length !== 1) return rejectSample();
      const [grant] = matching;
      if (grant.state !== 'recording' || grant.participantId !== 'popeye' || !Number.isSafeInteger(grant.expiresAt)
        || grant.expiresAt <= now() || grant.acquisition.status !== 'acquired') return;

      const snapshot = assertStampedTopology(files, ledger.receiverTopology);
      const currentTopology = parseTopology(snapshot.bytes);
      const sourceId = currentTopology.physical.get(key);
      if (!sourceId || !grant.sourceIds.includes(sourceId)) return rejectSample();
      const registrationId = currentRegistration(binding, currentTopology.sources.get(sourceId));
      if (!registrationId || !grant.routes.some(route => route.sourceId === sourceId && route.receiverIds.includes(binding.id))
        || !grant.acquisition.stops?.some(stop => stop.sourceId === sourceId && stop.id === binding.id
          && stop.endpoint === collector && stop.registrationId === registrationId)) return;

      const measurement = readMeasurement(grant);
      const projected = measurement && samples.project(grant, { ...measurement, sourceId });
      if (!projected) return rejectSample();
      // A topology or ledger replacement during projection invalidates this sample.
      assertStampedTopology(files, ledger.receiverTopology);
      if (readLedgerFile(files).identity !== ledgerFile.identity || grant.expiresAt <= now()) return;
      const { instanceId, participantId } = grant;
      // A take-local binding position correlates ANT observations without
      // exposing a device identifier outside the collector.
      const ant = origin.transport === 'ant' ? {
        binding: currentTopology.sources.get(sourceId).findIndex(source => sourceKey(source) === key),
        counter: measurement.counter,
      } : undefined;
      Promise.resolve(samples.accept(projected, {
        instanceId, participantId, grantId: grant.acquisition.grantId,
        endpoint: collector, receiverId: binding.id, registrationId, ...(ant && { ant }),
      }, sourceId)).catch(rejectSample);
    } catch {
      rejectSample();
    }
  }

  function enumerate(sourceId, includeReturnCapability, forHandback) {
    assertTopology();
    const sources = topology.sources.get(sourceId);
    if (!sources) throw unavailable();
    const receives = key => sources.some(source => coversOrigin(key, sourceKey(source)));
    const listeners = [...bindings.values()].filter(({ key }) => receives(key));
    const registered = new Set(listeners.map(({ key }) => key));
    const unavailable = Object.entries(names).filter(([key]) => receives(key) && !registered.has(key))
      .map(([key, id]) => ({ id, registrationId: null, ...(includeReturnCapability && { exact: exactAntKey(key) }) }));
    return [...listeners.map(binding => ({
      id: binding.id, registrationId: currentRegistration(binding, sources, forHandback),
      ...(includeReturnCapability && {
        exact: exactAntKey(binding.key), sensorKind: binding.sensorKind,
        returnCapable: typeof samples.discardPending === 'function'
          && (binding.transport === 'ble' || typeof binding.acquireHomeInput === 'function' && (binding.canRenew?.() ?? true)),
      }),
    })), ...unavailable];
  }

  async function answer(body) {
    if (!object(body) || !id(body.sourceId)) throw unavailable();
    const includeReturnCapability = body.action === 'return-capability';
    const quiet = body.action === 'quiet';
    const handbackEnumeration = body.action === 'enumerate-handback';
    const receivers = enumerate(body.sourceId, includeReturnCapability, quiet || handbackEnumeration);
    if ((body.action === 'enumerate' || includeReturnCapability || handbackEnumeration) && Object.keys(body).length === 2) {
      return { receivers, revision: sourceRevisions.get(body.sourceId) };
    }
    const { grantId, instanceId, generation, takeId, receiverId, registrationId, acquisitionId } = body;
    if ((!quiet && body.action !== 'stop') || Object.keys(body).length !== (quiet ? 9 : 8)
      || (quiet && !id(acquisitionId)) || !id(receiverId) || !id(registrationId)
      || !receivers.some(receiver =>
      receiver.id === receiverId && receiver.registrationId === registrationId)) throw unavailable();
    const ledger = readLedger(files);
    assertStampedTopology(files, ledger.receiverTopology);
    const active = fencedGrants(ledger);
    const grant = active.find(entry => entry.acquisition.grantId === grantId
      && entry.acquisition.status === 'blocked' && entry.instanceId === instanceId
      && entry.generation === generation && entry.takeId === takeId);
    if (!grant?.routes.some(route => route.sourceId === body.sourceId && route.receiverIds.includes(receiverId))) throw unavailable();
    const reply = { grantId, instanceId, generation, takeId, sourceId: body.sourceId, receiverId, registrationId,
      ...(quiet && { acquisitionId }) };
    if (body.action === 'stop') {
      if (grant.state !== 'preparing' || grant.expiresAt <= now() || grant.acquisition.topologyDigest !== topologyDigest) throw unavailable();
      return { ...reply, stopped: true };
    }
    if (!['ended', 'interrupted'].includes(grant.state) || !grant.acquisition.sourceKeys
      || typeof samples.discardPending !== 'function') throw unavailable();
    const retained = grant.acquisition.sourceKeys;
    const sourceBindings = topology.sources.get(body.sourceId);
    const registration = [...bindings].find(([, candidate]) => candidate.id === receiverId
      && currentRegistration(candidate, sourceBindings, true) === registrationId);
    if (!registration) throw unavailable();
    const [unregister, binding] = registration;
    const keys = retained.filter(key => coversOrigin(binding.key, key));
    binding.discardRecordingState?.(keys);
    for (const activeId of discarded.keys()) {
      if (!active.some(entry => entry.acquisition.grantId === activeId)) discarded.delete(activeId);
    }
    if (!discarded.has(grantId)) discarded.set(grantId, new Map());
    const counts = discarded.get(grantId);
    const receiverRoute = [body.sourceId, receiverId].join(':');
    const count = samples.discardPending(reply);
    counts.set(receiverRoute, (counts.get(receiverRoute) ?? 0) + count);
    const discardedEvents = counts.get(receiverRoute);
    if (binding.transport === 'ant') {
      const renewed = await Promise.allSettled(keys.map(key => prepareHomeInput(binding, key, acquisitionId)));
      if (renewed.some(result => result.status === 'rejected') || !bindings.has(unregister)
        || currentRegistration(binding, sourceBindings) !== registrationId) {
        return { ...reply, quiet: false, inputAcquisitionUnavailable: true, discardedEvents };
      }
      assertTopology();
    }
    return { ...reply, quiet: true, discardedEvents };
  }

  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || req.url !== '/') throw unavailable();
      const result = await answer(await readJson(req, 16 * 1024));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(result));
    } catch {
      res.writeHead(404).end();
    }
  });
  server.requestTimeout = 4_000;
  server.headersTimeout = 4_000;

  return Object.freeze({
    allowsHome, homeAdmission, recordingActive, registerReceiver, projectRecordingSample,
    readExactAntInventory: () => readExactAntInventory(files, collector, names),
    recordingSampleCounts: () => ({ rejected }),
    async listen() {
      const socket = files.socketPath(collector);
      await withReceiverSocketStartup(socket, files.assertRoot, async assertCurrent => {
        await new Promise((resolve, reject) => {
          server.once('error', reject);
          server.listen(socket, () => {
            server.removeListener('error', reject);
            resolve();
          });
        });
        try {
          assertCurrent();
          chmodSync(socket, 0o600);
          publishRevisions();
        } catch (error) {
          await this.close();
          throw error;
        }
      });
    },
    async close() {
      for (const unregister of bindings.keys()) unregister();
      if (server.listening) {
        for (const sourceId of sourceRevisions.keys()) sourceRevisions.set(sourceId, randomUUID());
        try { publishRevisions(); }
        finally {
          await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
        }
      }
    },
  });
}

const samplePayloadLimit = 2048;

function createRecordingSampleSender(files) {
  const pending = new Map();
  return {
    project: sanitizeSensorEvent,
    discardPending(identity) {
      let discarded = 0;
      for (const [route, entry] of pending) {
        if (!['grantId', 'sourceId', 'receiverId'].every(key => identity[key] === entry[key])) continue;
        pending.delete(route);
        entry.controller.abort();
        discarded += 1;
      }
      return discarded;
    },
    async accept(event, proof, sourceId) {
      // A display alias can combine ANT and BLE readings. Bound in-flight work
      // per receiver so one transport cannot block another on the same source.
      const route = JSON.stringify([proof.grantId, sourceId, proof.receiverId]);
      if (pending.has(route)) return;
      const socketPath = files.sampleSocketPath();
      const socket = lstatSync(socketPath);
      if (!socket.isSocket() || !privateOwned(socket)) throw unavailable();
      const payload = JSON.stringify({ ...proof, event });
      if (Buffer.byteLength(payload) > samplePayloadLimit) throw unavailable();
      const controller = new AbortController();
      const entry = { ...proof, sourceId, controller };
      pending.set(route, entry);
      try {
        await new Promise((resolve, reject) => {
          const req = request({
            socketPath, method: 'POST', agent: false,
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(1_000)]),
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
          }, res => {
            res.resume();
            if (res.statusCode === 204) resolve();
            else reject(unavailable());
          });
          req.on('error', reject);
          req.end(payload);
        });
      } finally {
        if (pending.get(route) === entry) pending.delete(route);
      }
    },
  };
}

/** Single-purpose same-UID transport. It returns only admission status. */
export async function listenRecordingSampleSocket(root, accept) {
  const files = controlRoot(root);
  const socketPath = files.sampleSocketPath();
  if (typeof accept !== 'function') throw unavailable();
  const server = createServer({
    requestTimeout: 2_000, headersTimeout: 2_000, connectionsCheckingInterval: 1_000,
  }, async (req, res) => {
    let status = 404;
    try {
      if (req.method === 'POST' && req.url === '/' && req.headers['content-type'] === 'application/json'
        && !req.headers.origin && (await accept(await readJson(req, samplePayloadLimit))) === true) status = 204;
    } catch { /* Any transport or admission error drops the sample. */ }
    res.writeHead(status, { 'Cache-Control': 'no-store', Connection: 'close' }).end();
  });
  server.maxConnections = 64;
  server.on('clientError', (_error, socket) => socket.destroy());
  const close = () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  // A runtime that crashed leaves its socket behind. Only a dead one is reclaimed.
  await withReceiverSocketStartup(socketPath, files.assertRoot, async assertCurrent => {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
    try {
      assertCurrent();
      chmodSync(socketPath, 0o600);
    } catch (error) {
      await close();
      throw error;
    }
  });
  return Object.freeze({ close });
}

function ask(files, collector, message, signal) {
  const socketPath = files.socketPath(collector);
  const socket = lstatSync(socketPath);
  if (!socket.isSocket() || !privateOwned(socket)) throw unavailable();
  const serialized = JSON.stringify(message);
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, method: 'POST', agent: false, signal, headers: {
      'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(serialized),
    } }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(unavailable());
        return;
      }
      readJson(res, 32 * 1024).then(resolve, reject);
    });
    req.on('error', reject);
    req.end(serialized);
  });
}

export async function withReceiverDeadline(timeoutMs, operation) {
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => {
          const error = new Error('Recording receiver deadline expired');
          controller.abort(error);
          reject(error);
        }, timeoutMs);
      }),
      operation(controller.signal),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Topology and the complete private socket directory are independent of the grant. */
export function createReceiverAcquisitionClient(root) {
  return Object.freeze({
    withDeadline: withReceiverDeadline,
    prepareTopologyUpdate(ledger, bytes) {
      const files = controlRoot(root);
      const active = fencedGrants(ledger);
      const next = parseTopology(bytes);
      const stamp = ledger.receiverTopology;
      if (active.length && !stamp) throw unavailable();
      function assertCurrent() {
        return stamp ? assertStampedTopology(files, stamp) : null;
      }
      const current = assertCurrent();
      if (current?.bytes.equals(bytes)) return null;
      const previous = current && parseTopology(current.bytes);
      if (active.length && collectorRoster(previous) !== collectorRoster(next)) throw unavailable();
      const grants = ledger.grants.map(grant => {
        if (!grant.acquisition) return grant;
        const { sourceKeys, stops: _stops, ...acquisition } = grant.acquisition;
        if (sourceKeys === null || sourceKeys.some(key => next.physical.has(key)
          && !grant.sourceIds.includes(next.physical.get(key)))) throw unavailable();
        const after = grant.sourceIds.map(sourceId => mappedSourceKeys(next, [sourceId]));
        const changed = after.some((keys, index) => {
          const before = mappedSourceKeys(previous, [grant.sourceIds[index]]);
          return before.length !== keys.length || before.some(key => !keys.includes(key));
        });
        if (!changed) return grant;
        const union = [...new Set([...sourceKeys, ...after.flat()])];
        return { ...grant, acquisition: { ...acquisition, status: 'blocked', sourceKeys: union } };
      });
      function readPublishedStamp() {
        const snapshot = readTopology(files);
        if (!snapshot.bytes.equals(bytes)) throw unavailable();
        return topologyStamp(snapshot);
      }
      return { grants, assertCurrent, readPublishedStamp, assertPublished: expected => assertStampedTopology(files, expected) };
    },
    captureFence({ sourceIds }) {
      try {
        const files = controlRoot(root);
        const ledger = readLedger(files);
        const { bytes } = assertStampedTopology(files, ledger.receiverTopology);
        return { topologyDigest: ledger.receiverTopology.digest, sourceKeys: mappedSourceKeys(parseTopology(bytes), sourceIds) };
      } catch {
        return { topologyDigest: null, sourceKeys: null };
      }
    },
    async withFencedIdentities(grant, operation, { requireReceiverCoverage = false } = {}) {
      const files = controlRoot(root);
      const ledger = readLedger(files);
      const current = fencedGrants(ledger).find(entry => entry.acquisition.grantId === grant.acquisition?.grantId
        && entry.instanceId === grant.instanceId && entry.generation === grant.generation && entry.takeId === grant.takeId);
      if (!current || current.acquisition.sourceKeys === null) throw unavailable();
      const assertTopologyCurrent = () => { assertStampedTopology(files, ledger.receiverTopology); };
      if (requireReceiverCoverage) {
        const topology = parseTopology(assertStampedTopology(files, ledger.receiverTopology).bytes);
        for (const key of current.acquisition.sourceKeys) {
          const receivers = configuredReceivers(topology, key);
          if (!receivers.length || receivers.some(receiver => !current.receiverIds.includes(receiver))) throw unavailable();
        }
      }
      // The caller holds the ledger writer lock through this callback. The same
      // lock excludes topology publication until the exact grant is released.
      assertTopologyCurrent();
      return operation(Object.freeze([...current.acquisition.sourceKeys]), assertTopologyCurrent);
    },
    assertTopology(digest) {
      const files = controlRoot(root);
      const ledger = readLedger(files);
      if (digest === null || ledger.receiverTopology?.digest !== digest) throw unavailable();
      assertStampedTopology(files, ledger.receiverTopology);
    },
    matchesSampleTransport(grant, sourceId, proof) {
      const files = controlRoot(root);
      const ledger = readLedger(files);
      if (ledger.receiverTopology?.digest !== grant.acquisition.topologyDigest) return false;
      const topology = parseTopology(assertStampedTopology(files, ledger.receiverTopology).bytes);
      const entries = Object.hasOwn(topology.collectors, proof.endpoint) ? topology.collectors[proof.endpoint] : {};
      const receiverKey = Object.keys(entries).find(key => entries[key] === proof.receiverId);
      if (receiverKey?.startsWith('ble:')) return !Object.hasOwn(proof, 'ant');
      if (!receiverKey?.startsWith('ant:')) return false;
      const { binding, counter } = proof.ant ?? {};
      const source = topology.sources.get(sourceId)?.[binding];
      return Object.keys(proof.ant ?? {}).length === 2 && Number.isSafeInteger(binding) && binding >= 0
        && source?.transport === 'ant' && Number.isInteger(counter)
        && normalizeRecordingAntCounter(proof.event.kind, counter) === counter;
    },
    async enumerateReceivers(sourceId, { signal, observeCurrent, includeReturnCapability = false, expectedReceiverIds, forHandback = false }) {
      const files = controlRoot(root);
      const ledger = readLedger(files);
      const topology = parseTopology(assertStampedTopology(files, ledger.receiverTopology).bytes);
      if (includeReturnCapability) {
        for (const key of mappedSourceKeys(topology, [sourceId])) {
          const receivers = configuredReceivers(topology, key);
          if (!receivers.some(receiver => !expectedReceiverIds || expectedReceiverIds.includes(receiver))) throw unavailable();
        }
      }
      const configured = Object.keys(topology.collectors).sort();
      const present = files.list().filter(name => name.startsWith('rx-') && name.endsWith('.sock')).sort();
      if (JSON.stringify(configured.map(socketName)) !== JSON.stringify(present)) throw unavailable();
      const replies = await Promise.all(configured.map(async endpoint => {
        const socketPath = files.socketPath(endpoint);
        const socketIdentity = identity(lstatSync(socketPath));
        const action = includeReturnCapability ? 'return-capability' : forHandback ? 'enumerate-handback' : 'enumerate';
        const { receivers, revision } = await ask(files, endpoint, { action, sourceId }, signal);
        if (observeCurrent) {
          if (!id(revision)) throw unavailable();
          observeCurrent(() => {
            const currentSocket = lstatSync(files.socketPath(endpoint));
            const current = JSON.parse(files.read(revisionsName(endpoint), revisionLimit).bytes);
            if (current[sourceId] !== revision || identity(currentSocket) !== socketIdentity || !privateOwned(currentSocket)) {
              throw unavailable();
            }
          });
        }
        return receivers.map(({ id, registrationId, returnCapable, sensorKind, exact }) => ({
          id, registrationId, endpoint, ...(includeReturnCapability && { returnCapable: returnCapable === true, sensorKind, exact: exact === true }),
        }));
      }));
      return replies.flat();
    },
    closeRecordingDelivery(receiver, identity, { signal }) {
      return ask(controlRoot(root), receiver.endpoint, { action: 'quiet', ...identity }, signal);
    },
    stopHomeDelivery(receiver, sourceId, grantStop, { signal }) {
      if (sourceId !== grantStop.sourceId) throw unavailable();
      return ask(controlRoot(root), receiver.endpoint, { action: 'stop', ...grantStop }, signal);
    },
  });
}
