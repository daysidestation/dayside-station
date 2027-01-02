import { project } from './DeviceActivityProjection.mjs';
import { uuid } from '#system/utils/id.mjs';
import { validate, validateReport } from '#shared-contracts/device-activity/registry.mjs';
import { controlsOf, count, text } from '#shared-contracts/device-activity/contexts.mjs';
import {
  observeEntries, reconcile, mergeReports, sampleDeadline, expireSamples, sessionKey,
} from '#shared-contracts/device-activity/merge.mjs';

import { HEARTBEAT_MS as PHONE_INTERVAL } from './PhoneInboxService.mjs';

const TTL = 15000;
/** How far a publisher's clock may run ahead of ours. Two computers drift apart by milliseconds an hour. */
const CLOCK_AHEAD_MS = 5000;
/** Every device is one page, and its record is its own (DeviceScreens). */
const ONE_PAGE_EACH = {deviceOf:id => id,addressOf:id => id,mainOf:() => null,isInside:() => false};

const earlier = (row,ms) => (row?.sampledAt === undefined ? row : {...row,sampledAt:Math.max(0,row.sampledAt - ms)});
/** A report from a clock that runs a little ahead, told in our time: every reading in it moves by the same amount. */
function onOurClock(report,now) {
  const ahead = report.observedAt - now;
  if (!(ahead > 0 && ahead <= CLOCK_AHEAD_MS)) return report;
  return {...report,observedAt:now,activities:report.activities.map(entry => ({...entry,
    ...(entry.progress && {progress:entry.progress.map(row => earlier(row,ahead))}),
    ...(entry.contexts && {contexts:entry.contexts.map(context => ({...context,payload:earlier(context.payload,ahead)}))}),
    ...(entry.payload?.participants && {payload:{...entry.payload,participants:entry.payload.participants.map(row => earlier(row,ahead))}}),
  }))};
}

// Called only after authorizing the activity for an extended read. A new
// playback tick can advance independently of an unchanged queue.
function matchingQueue(reports,payload) {
  const owner = payload.meta.playbackOwner;
  if (!owner?.queueItemId || owner.contentId !== payload.currentItem?.contentId) return [];
  if (payload.currentItem.queueItemId && payload.currentItem.queueItemId !== owner.queueItemId) return [];
  let items;
  for (const {legacy} of reports.values()) {
    const selected = legacy?.selected;
    if (!selected || selected.sessionId !== payload.sessionId || selected.ownerId !== payload.meta.ownerId
      || legacy.owner.ownerInstanceId !== owner.ownerInstanceId || legacy.owner.queueRevision !== owner.queueRevision
      || selected.contentId !== owner.contentId || selected.queueItemId !== owner.queueItemId) continue;
    if (items) return []; // Ambiguous across outputs.
    items = selected.items;
  }
  return items ?? [];
}

/** Internal, unfiltered observations. Transports must project per recipient.
 * Identity comes exclusively from authenticated registration. Epoch and
 * generation are monotonic server-trusted counters, never report fields.
 */
export class DeviceActivityService {
  #devices = new Map();
  #leases = new Map();
  #listeners = new Set();
  #clock;
  #canonicalize;
  #acceptsPublisher;
  #scheduler;
  #capabilitiesFor;
  #screensFor;
  #switchesFor;
  #logger;
  #screens;
  #revision = 0;
  // A device whose screens are changing over, by id: its record as it was.
  #frozen = new Map();

  constructor({clock = Date, canonicalize = id => id, acceptsPublisher = () => true, scheduler, capabilitiesFor = () => [], screensFor = () => [], switchesFor = () => [], screens = ONE_PAGE_EACH, logger = console} = {}) {
    this.#clock = clock;
    this.#canonicalize = canonicalize;
    this.#acceptsPublisher = acceptsPublisher;
    this.#scheduler = scheduler;
    this.#capabilitiesFor = capabilitiesFor;
    this.#screensFor = screensFor;
    this.#switchesFor = switchesFor;
    this.#logger = logger;
    this.#screens = screens;
  }

  // A device with several screens has one record a screen, under the screen's address. The device's own id
  // means its main screen.
  #key(id) {
    const deviceId = this.#canonicalize(id);
    return (!this.#screens.isInside(deviceId) && this.#screens.mainOf(deviceId)) || deviceId;
  }

  /** Keeps what a device reports as it is, until `thaw`: something is moving between its screens. */
  freeze(id) {
    const d = this.#fresh(id);
    this.#frozen.set(id,{...d,reports:new Map(d.reports)});
  }

  /** The device reports its main screen again, and whoever waits on it is told. */
  thaw(id) {
    this.#frozen.delete(id);
    const d = this.#devices.get(this.#key(id));
    if (d) this.#commit(d,d.reports);
  }

  /** Something the station itself says about a device is new: whoever waits on it is told. */
  statusChanged(id) {
    const d = this.#devices.get(this.#key(id));
    if (d) this.#commit(d,d.reports);
  }

  #device(id) {
    const deviceId = this.#key(id);
    if (!text(deviceId)) throw new TypeError('Invalid device');
    if (!this.#acceptsPublisher(this.#screens.deviceOf(deviceId))) return;
    if (!this.#devices.has(deviceId)) this.#devices.set(deviceId,{
      deviceId, revision:0, reports:new Map(), slots:new Map(), epochs:new Map(), bootAt:new Map(),
      playback:new Map(), retired:new Map(), retiredInstances:new Map(),
    });
    return this.#devices.get(deviceId);
  }

  acceptsPublisher(id) { return this.#acceptsPublisher(this.canonicalId(id)); }
  canonicalId(id) { return this.#canonicalize(id); }
  knownDeviceIds() { return [...new Set([...this.#devices.keys()].map(id => this.#screens.deviceOf(this.canonicalId(id))))]; }

  // Only the native media slot represents the phone player. A browser,
  // foreground window or second output cannot take its controls.
  nativePlayback(id) {
    if (this.canonicalId(id) !== id) return undefined;
    const device = this.#fresh(id);
    const report = device.reports.get(JSON.stringify([device.deviceId,undefined,'native']));
    if (!report) return undefined;
    const players = report.activities.filter(e => sessionKey(e));
    if (players.length > 1) return undefined;
    return {observedAt:report.observedAt,session:players[0]?.payload};
  }
  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  open({deviceId,connectionId,slot,bootEpoch=0,generation=0,hardwareId,outputId,instanceId,intervalMs}) {
    if (![connectionId,slot].every(text) || !count(bootEpoch) || !count(generation)
      || [hardwareId,outputId,instanceId].some(v => v !== undefined && !text(v))) {
      throw new TypeError('Invalid producer identity');
    }
    const d = this.#device(deviceId);
    if (!d) throw new Error('Activity publishing disabled');
    const hardware = hardwareId ?? d.deviceId;
    const key = JSON.stringify([hardware,outputId,slot]);
    const epoch = d.epochs.get(hardware) ?? 0;
    const previous = d.slots.get(key);
    const retiredInstances = d.retiredInstances.get(key) ?? new Set();
    if (bootEpoch < epoch || retiredInstances.has(instanceId)
      || (bootEpoch === epoch && previous && generation <= previous.generation)) {
      throw new Error('Retired producer');
    }
    const reports = new Map(d.reports);
    if (bootEpoch > epoch) {
      d.bootAt.set(hardware,this.#clock.now());
      for (const [id,report] of reports) {
        if (report.legacy?.hardware === hardware) reports.delete(id);
      }
    }
    for (const [id,owner] of d.slots) {
      if (id !== key && !(owner.hardware === hardware && bootEpoch > epoch)) continue;
      if (owner.instanceId && id !== key) {
        const instances = d.retiredInstances.get(id) ?? new Set();
        instances.add(owner.instanceId);
        d.retiredInstances.set(id,instances);
      }
      this.#leases.delete(owner.token);
      d.slots.delete(id);
      reports.delete(id);
    }
    if (previous?.instanceId && previous.instanceId !== instanceId) retiredInstances.add(previous.instanceId);
    d.retiredInstances.set(key,retiredInstances);
    d.epochs.set(hardware,bootEpoch);
    const token = uuid();
    // Cadence is supplied only at trusted server registration. A client
    // report cannot extend its own lease or the age of a rider measurement.
    const ttl = hardwareId === 'server:piano-speaker' && Number.isSafeInteger(intervalMs) && intervalMs > 0
      ? 3 * intervalMs : TTL;
    const owner = {token,key,hardware,instanceId,connectionId,generation,device:d,ttl,
      revision:-1, observedAt:this.#clock.now()};
    d.slots.set(key,owner);
    this.#leases.set(token,owner);
    if (reports.size !== d.reports.size) this.#commit(d,reconcile(reports));
    return token;
  }

  owns(token,connectionId) {
    return text(connectionId) && this.#leases.get(token)?.connectionId === connectionId;
  }

  close(token) {
    const owner = this.#leases.get(token);
    if (!owner) return;
    this.#leases.delete(token);
    const d = owner.device;
    const reports = new Map(d.reports);
    if (reports.delete(owner.key)) this.#commit(d,reconcile(reports));
  }

  replace(token, revision, sent) {
    const owner = this.#leases.get(token);
    if (!owner || !count(revision) || revision <= owner.revision) throw new Error('Stale producer');
    validateReport(sent);
    const d = owner.device;
    const now = this.#clock.now();
    const report = onOurClock(sent,now);
    if (report.observedAt < owner.observedAt || report.observedAt > now || now - report.observedAt >= owner.ttl
      || (report.revision !== undefined && report.revision !== revision)
      || (report.deviceId && ![this.#key(report.deviceId),this.#screens.addressOf(this.#canonicalize(report.deviceId))].includes(d.deviceId))) {
      throw new Error('Invalid observation');
    }
    this.#expire(d,now);
    const {observedAt,activities,status} = structuredClone(report);
    const next = this.#prepare(d,owner.key,observedAt,activities,status,false,now,owner.ttl);
    owner.revision = revision;
    owner.observedAt = observedAt;
    // Revisions to the same hardware sample never count as fresh contact.
    const enrichment = ['server:hub','server:piano-speaker'].includes(owner.hardware) && d.reports.get(owner.key)?.observedAt === observedAt;
    const speakerProbe = owner.hardware.startsWith('server:') && status?.speaker && !status.hub && !activities.length;
    this.#commit(d,next,enrichment || speakerProbe ? undefined : now,observedAt,owner.ttl);
    return this.#snapshot(d);
  }

  #prepare(d,key,observedAt,entries,status,legacy,now,ttl = TTL) {
    const activities = observeEntries(entries,d.reports.get(key),observedAt).map(e => {
      if (e.payload.participants?.some?.(p => p.sampledAt > observedAt)) throw new Error('Future sample');
      return expireSamples(e,now);
    });
    // Reconciliation removes duplicate legacy activities. Retain a reference
    // to the selected queue only for the lifetime of this legacy observation.
    if (legacy?.owner && activities.length) {
      const {sessionId,meta,currentItem,queue} = activities[0].payload;
      const {contentId,queueItemId} = meta.playbackOwner;
      if (queueItemId && !queue.compact && currentItem.contentId === contentId
        && (!currentItem.queueItemId || currentItem.queueItemId === queueItemId)) {
        legacy.selected = {sessionId,ownerId:meta.ownerId,contentId,queueItemId,items:queue.items};
      }
    }
    const reports = reconcile(new Map(d.reports).set(key,{observedAt,receivedAt:now,
      expiresAt:observedAt + ttl,activities,status,legacy}));
    const updates = new Map();
    for (const entry of reports.get(key).activities) {
      const owner = sessionKey(entry) && entry.payload.meta.playbackOwner;
      if (!owner) continue;
      const hardware = legacy?.hardware ?? d.slots.get(key).hardware;
      const epoch = legacy?.epoch ?? d.epochs.get(hardware);
      const id = JSON.stringify([hardware,epoch,owner.ownerInstanceId,owner.sessionId]);
      const prior = d.playback.get(id);
      if (prior && (owner.playbackRevision < prior.playbackRevision || owner.queueRevision < prior.queueRevision)) {
        throw new Error('Stale playback owner');
      }
      const {playbackRevision,queueRevision} = owner;
      updates.set(id,{playbackRevision,queueRevision});
    }
    for (const [id,owner] of updates) d.playback.set(id,owner);
    return reports;
  }

  // Old bridges have no lease. Only complete SessionSnapshots can prove
  // playback. Cached phone polls count as contact, never a new observation.
  observeLegacy({deviceId,snapshot,hardwareId,outputId,bootEpoch}) {
    const now = this.#clock.now();
    const d = this.#device(deviceId);
    if (!d) return;
    this.#expire(d,now);
    // The arcade meter already publishes this run as game.session. Its
    // compatibility snapshot must neither duplicate it nor clear other media.
    if (snapshot.meta?.authority === 'arcade-session') return this.contact(deviceId);
    // The bridge sends the same lane over the legacy bus after replacing
    // its authoritative set. A metadata update is not another heartbeat.
    if (snapshot.sessionId?.startsWith?.('playback-hub-') && [...d.slots.values()].some(slot =>
      slot.hardware === 'server:hub' && d.reports.has(slot.key))) return;
    const observedAt = Date.parse(snapshot.meta?.updatedAt);
    const hardware = hardwareId ?? d.deviceId;
    const epoch = d.epochs.get(hardware) ?? 0;
    if (bootEpoch !== undefined && bootEpoch !== epoch) return;
    // Untagged packets from the boundary millisecond cannot establish
    // which boot emitted them. Only registration can advance the epoch.
    const boundary = d.bootAt.get(hardware);
    const fromCurrentBoot = boundary === undefined || observedAt > boundary
      || (observedAt === boundary && bootEpoch === epoch);
    if (snapshot.meta?.playbackOwner?.ownerInstanceId?.startsWith?.('phone-inbox:')
      || (snapshot.state === 'idle' && snapshot.sessionId === 'phone-' + deviceId)) {
      const sample = fromCurrentBoot && count(observedAt) && observedAt <= now ? observedAt : undefined;
      this.contact(deviceId,sample,3 * PHONE_INTERVAL);
      return;
    }
    if (!fromCurrentBoot) return;
    const key = 'legacy:' + JSON.stringify([hardware,outputId,snapshot.meta?.ownerId ?? d.deviceId]);
    const previous = d.reports.get(key);
    const owner = snapshot.meta?.playbackOwner;
    const prior = previous?.legacy?.owner;
    const comparable = owner && prior && owner.ownerInstanceId === prior.ownerInstanceId
      && owner.sessionId === prior.sessionId;
    const regressed = comparable && (owner.playbackRevision < prior.playbackRevision
      || owner.queueRevision < prior.queueRevision);
    const advanced = comparable && (owner.playbackRevision > prior.playbackRevision
      || owner.queueRevision > prior.queueRevision);
    if (!count(observedAt) || observedAt > now || now - observedAt >= TTL
      || observedAt <= (d.retired.get(snapshot.sessionId) ?? -1)
      || regressed || observedAt < previous?.observedAt
      || (observedAt === previous?.observedAt && !advanced)) {
      this.contact(deviceId);
      return;
    }
    // SessionSnapshot allows a null audience and named guests. Normalize
    // those legacy forms without modifying the selected control snapshot.
    if (snapshot.audience === null) {
      snapshot = {...snapshot};
      delete snapshot.audience;
    } else if (Array.isArray(snapshot.audience?.people)) {
      snapshot = {...snapshot,audience:{...snapshot.audience,people:snapshot.audience.people.map(person=>{
        if (person?.guest !== true) return person;
        const {name,...guest} = person;
        return guest;
      })}};
    }
    const entry = {id:'legacy:'+snapshot.sessionId,schema:'media.playback',version:1,primary:false,
      label:snapshot.currentItem?.title || 'Playback',payload:snapshot};
    if (!validate(entry)) return this.contact(deviceId,observedAt);
    const active = !['idle','ended','error'].includes(snapshot.state) && snapshot.currentItem;
    // Preserve stop revisions even when the active set is empty.
    const legacy = {hardware,epoch,owner:owner && {
      ownerInstanceId:owner.ownerInstanceId, sessionId:owner.sessionId,
      playbackRevision:owner.playbackRevision, queueRevision:owner.queueRevision,
    }};
    const next = this.#prepare(d,key,observedAt,active ? [structuredClone(entry)] : [],undefined,legacy,now);
    this.#commit(d,next,now,observedAt);
  }

  contact(id, observedAt, ttl = TTL) {
    const d = this.#device(id);
    if (!d) return;
    this.#commit(d,d.reports,this.#clock.now(),observedAt,ttl);
  }

  recordLaunch(id, {phase,updatedAt}) {
    const d = this.#device(id);
    if (!d) return;
    d.launch = {phase,updatedAt};
    this.#commit(d,d.reports);
  }

  #commit(d,reports,receivedAt,observedAt,ttl = TTL) {
    // A late legacy packet may arrive after the authoritative set ended.
    // Keep only a short timestamp fence, never the previous session data.
    const now = this.#clock.now();
    for (const [id,at] of d.retired) if (now - at >= TTL) d.retired.delete(id);
    for (const [key,prior] of d.reports) {
      if (prior.legacy) continue;
      const remaining = new Set(reports.get(key)?.activities.map(sessionKey));
      for (const entry of prior.activities) {
        const id = sessionKey(entry);
        if (!id || remaining.has(id)) continue;
        d.retired.set(id,now);
        for (const report of reports.values()) {
          if (report.legacy?.selected?.sessionId === id) delete report.legacy.selected;
        }
      }
    }
    if (reports.size) d.hasReported = true;
    d.reports = reports;
    if (receivedAt !== undefined) {
      d.lastContactAt = Math.max(d.lastContactAt ?? 0,receivedAt);
      d.contactDeadline = Math.max(d.contactDeadline ?? 0,receivedAt + ttl);
      d.reachable = true;
    }
    if (observedAt !== undefined) d.observedAt = Math.max(d.observedAt ?? 0,observedAt);
    // One count for all records: a device that goes over to another screen's record never counts back.
    d.revision = ++this.#revision;
    d.cancel?.();
    let deadline = d.reachable ? d.contactDeadline : Infinity;
    for (const report of reports.values()) {
      deadline = Math.min(deadline,report.expiresAt);
      for (const entry of report.activities) deadline = Math.min(deadline,sampleDeadline(entry));
    }
    if (Number.isFinite(deadline)) {
      d.cancel = this.#scheduler?.after(Math.max(0,deadline-this.#clock.now()),() => this.#expire(d,this.#clock.now()));
    }
    const deviceId = this.#screens.deviceOf(d.deviceId);
    const shown = deviceId !== d.deviceId && this.#screens.mainOf(deviceId) === d.deviceId && !this.#frozen.has(deviceId);
    for (const id of shown ? [d.deviceId,deviceId] : [d.deviceId]) for (const listener of this.#listeners) {
      try { listener(id); }
      catch { this.#logger.warn?.('device-activity.listener-failed'); }
    }
  }

  #expire(d,now) {
    let changed = false;
    if (d.reachable && now >= d.contactDeadline) {
      d.reachable = false;
      changed = true;
    }
    const next = new Map();
    for (const [key,report] of d.reports) {
      if (now >= report.expiresAt) { changed = true; continue; }
      const activities = report.activities.map(e => {
        const updated = expireSamples(e,now);
        if (updated !== e) changed = true;
        return updated;
      });
      next.set(key,{...report,activities});
    }
    if (changed) this.#commit(d,reconcile(next));
  }

  expire(now=this.#clock.now()) {
    for (const d of this.#devices.values()) this.#expire(d,now);
  }

  #snapshot({deviceId,revision,observedAt,reports,lastContactAt,reachable,launch,hasReported},reader,view = 'summary',cursor) {
    const {activities,status} = mergeReports(reports,reachable);
    const configured = this.#capabilitiesFor(deviceId);
    if (configured?.length) status.capabilities = [...new Set([...configured,...status.capabilities ?? []])];
    const screens = this.#screensFor(deviceId);
    if (screens.length) status.screens = screens;
    if (reader !== undefined) this.#addSwitches(deviceId,status);
    const snapshot = {version:1,deviceId,revision,activities,status,
      ...(!hasReported && {contactOnly:true}),
      ...(observedAt !== undefined && {observedAt}),
      ...(lastContactAt !== undefined && {lastContactAt,lastContactAgoMs:Math.max(0,this.#clock.now() - lastContactAt)}),...(launch && {launch})};
    // Only trusted synchronous policy callbacks see internal entries. Detach
    // the projected page, leaving the full queues in the service.
    const queueFor = payload => matchingQueue(reports,payload);
    return structuredClone(reader === undefined ? snapshot : project(snapshot,reader,view,cursor,queueFor));
  }

  #fresh(id) {
    const deviceId = this.#canonicalize(id);
    if (this.#frozen.has(deviceId)) return this.#frozen.get(deviceId);
    const d = this.#devices.get(this.#key(id));
    if (!d) return {deviceId,revision:0,reports:new Map()};
    this.#expire(d,this.#clock.now());
    return d.deviceId === deviceId ? d : {...d,deviceId};
  }

  revision(id) { return this.#fresh(id).revision; }
  summary(id,reader) { return this.#snapshot(this.#fresh(id),reader ?? {}); }
  extended(id,reader,cursor) { return this.#snapshot(this.#fresh(id),reader ?? {},'extended',cursor); }
  /** One reader's page of a device's whole record. The router asks for this, so it need not know how a page is cut. */
  page(deviceId,reader,view,cursor) {
    const snapshot = this.current(deviceId);
    this.#addSwitches(snapshot.deviceId,snapshot.status);
    return project(snapshot,reader,view,cursor);
  }

  /** Only for a reader outside: asking for them has the states read again. */
  #addSwitches(deviceId,status) {
    const switches = this.#switchesFor(deviceId);
    if (switches.length) status.switches = switches;
  }

  /** What a device offers now that saves before it ends something: `{ activityId, action }` each. */
  savingControlsOf(id) {
    return this.current(id).activities.flatMap(e => controlsOf(e).filter(c => c.saves && c.available !== false)
      .map(c => ({activityId:e.id,action:c.id})));
  }

  /** A control one of the device's activities offers now, or undefined. */
  controlFor(id,activityId,action) {
    return controlsOf(this.current(id).activities.find(e => e.id === activityId)).find(c => c.id === action);
  }

  /**
   * What the page itself says may be done to the item a command is for: a list of command names, or null when it says
   * nothing (an older page, or nothing known is on). For `transport` that is the playback of `sessionId`; for `reading`,
   * the documents that are open.
   */
  offerOf(id,group,sessionId) {
    const {deviceId,activities} = this.current(id);
    const own = activities.filter(e => e.version === 1 && (group === 'reading' ? e.schema === 'reading.session'
      : group === 'transport' && e.schema === 'media.playback' && e.payload.sessionId === sessionId))
      .flatMap(e => (e.contexts ?? []).filter(c => c.schema === 'controlTarget' && c.payload.activityId === e.id
        && (c.payload.deviceId ?? deviceId) === deviceId));
    return own.length ? own.flatMap(c => c.payload.actions) : null;
  }

  current(id) { return this.#snapshot(this.#fresh(id)); }
}
