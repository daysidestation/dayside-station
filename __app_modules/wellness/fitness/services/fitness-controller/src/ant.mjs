/**
 * ANT+ Device Manager
 * Handles ANT+ USB dongles and sensor scanning for fitness devices
 */

import { attachRadio, dropUnplugged, openStick, publishRadios, radio, releaseStick, usbNode } from './radioHealth.mjs';
import { exec } from 'child_process';
import { promisify } from 'util';
import { createRequire } from 'module';
import { allowsHomeSample } from "./dataPathHealth.mjs";
import { createExactAntSources } from './exactAntSources.mjs';
import { createCadenceGate } from "./cadenceGate.mjs";
import { createHrBeatGate } from "./hrBeatGate.mjs";
import { createHrSpikeGate } from "./hrSpikeGate.mjs";
import { normalizeRecordingAntCounter, recordingAntCounterAdvances } from './recordingSampleProjection.mjs';

// Raw ANT+ HR fields kept on a spike line: they tell a corrupt packet
// (BeatCount advancing normally) from a beat misdetection.
function rawHrFields(data) {
  const out = {};
  for (const [key, value] of Object.entries(data || {})) {
    if (key === 'ComputedHeartRate' || key === 'BeatCount' || key === 'BeatTime'
        || key === 'PreviousBeat' || /page/i.test(key)) out[key] = value;
  }
  return out;
}

const execAsync = promisify(exec);
const require = createRequire(import.meta.url);

function loadExactHardware() {
  if (require('incyclist-ant-plus/package.json').version !== '0.3.5') {
    throw new Error('Unsupported ANT driver version for exact reception');
  }
  const { AntDevice } = require('incyclist-ant-plus/lib/bindings/index.js');
  const { HeartRateSensor, CadenceSensor, Messages } = require('incyclist-ant-plus');
  return {
    createDevice: deviceNo => new AntDevice({ deviceNo, startupTimeout: 5000 }),
    profiles: { HR: HeartRateSensor, CAD: CadenceSensor },
    commands: Messages,
  };
}

export class ANTPlusManager {
  /**
   * @param {Function} broadcastCallback
   * @param {{ logEvent?: (level: string, event: string, data: object) => void }} [options]
   *   logEvent ships a structured event to the app's log store. This
   *   service's own stdout never reaches it, which is how a spike packet
   *   went unrecorded on 2026-10-22.
   *   The remaining options come from the recording receiver control. Without
   *   them every sensor goes to home, as it always has.
   */
  constructor(broadcastCallback, {
    logEvent = null, allowsHome, homeAdmission, acquireHomeSource, registerReceiver, projectRecordingSample, exactInventory, antHardware,
  } = {}) {
    this.devices = new Map(); // Map of device index -> AntDevice
    this.radios = new Map();
    this.initialized = false; // whether initialize() has finished with every stick
    this.sensors = new Map();
    this.scanInterval = null;
    this.broadcastCallback = broadcastCallback;
    Object.assign(this, { allowsHome, homeAdmission, acquireHomeSource, registerReceiver, projectRecordingSample, exactInventory, antHardware });
    this.exactPools = [];
    this.releaseReceivers = new Set();
    this._logEvent = typeof logEvent === 'function' ? logEvent : null;
    this._lastLogTime = new Map(); // Throttle logging per device

    // Multi-dongle deduplication: when multiple USB dongles receive the same
    // ANT+ broadcast, each fires a 'data' event. Track last broadcast per
    // sensor to skip duplicates within a short window.
    this._lastBroadcast = new Map(); // deviceId-profile -> { ts, hr, cadence, power }
    this._dedupeWindowMs = 50; // Skip duplicates within 50ms

    // Gate cadence on revolution-count advancement so a sensor that holds its
    // last CalculatedCadence after the crank stops reports 0 instead of a stuck value.
    this._cadenceGate = createCadenceGate();

    // Plausibility gate for heart rate. The ANT+ scanner pairs to ANY device
    // broadcasting an HR page (wildcard scan), so dying straps and bike sensors
    // that emit a junk HR packet (e.g. 11, 10, 214 bpm) leak phantom series into
    // a session. Drop ANT+ HR readings outside a physiological window.
    this._missingPulse = new Map();
    this._minHr = 50;
    this._maxHr = 230;

    // Gate heart rate on BeatCount advancement. A strap waking from sleep replays
    // its pre-sleep HR (e.g. 161 hours later) and then zeros on a frozen beat
    // count; the range check alone passes the replay. HR is withheld until the
    // strap has counted two new beats, and again whenever the count freezes.
    this._hrBeatGate = createHrBeatGate();

    // Slew-limit heart rate: a >= 25 bpm jump inside 2s is held until the next
    // packet confirms it. One corrupt 204 bpm packet per strap became a Fire
    // ceremony twice on 2026-10-23; the beat gate and range check both pass it.
    this._hrSpikeGate = createHrSpikeGate();

    /**
     * Which sensors are currently speaking, and when each last did.
     *
     * This bridge logged only data lines and HR rejections — nothing about a
     * sensor arriving or going away. So a silent sensor was indistinguishable
     * from a still bike at every layer above, and a child got forfeited from a
     * race with "Stopped pedaling for 30s" while pedalling. Diagnosing that
     * took diffing race telemetry against raw service output by hand, because
     * the absence of a line is not something you can grep for.
     *
     * A wildcard scanner has no connection to lose, so presence IS recency:
     * a device that has not broadcast within `_absentAfterMs` has gone away.
     */
    this._presence = new Map(); // deviceId -> { lastSeen, profile }
    this._absentAfterMs = 10000;
    /**
     * Radio gaps: a sensor that is present but missed for a few seconds. A
     * wrist watch with a weak radio does this dozens of times a workout
     * (2026-12-25: 100 gaps over 2s in 35 minutes) and nothing recorded it:
     * SENSOR DOWN needs 10s of silence, and the 1 Hz data line only shows a
     * gap as two timestamps further apart. Each gap is a line here; the log
     * store gets one summary per sensor per minute.
     */
    this._radioGapMs = 2000;
    this._radioGaps = new Map(); // deviceId -> { start, count, totalMs, maxMs }
    /** Beat-gate freezes in progress: deviceId -> { start, packets }. */
    this._beatFrozen = new Map();
    this._presenceSweep = null;
  }

  /** First packet from a sensor we were not hearing: say so. A late one: note the gap. */
  _notePresence(deviceId, profile, now) {
    const known = this._presence.get(deviceId);
    this._presence.set(deviceId, { lastSeen: now, profile });
    const stamp = new Date(now).toISOString().slice(11, 19);
    if (!known) {
      console.log(`[${stamp}] ${deviceId} ${profile}: SENSOR UP (first broadcast)`);
      this._logEvent?.('info', 'fitness.ant.sensor_up', { deviceId, profile });
      return;
    }
    const gapMs = now - known.lastSeen;
    if (gapMs < this._radioGapMs) return;
    console.log(`[${stamp}] ${deviceId} ${profile}: radio gap ${gapMs}ms`);
    const gaps = this._radioGaps.get(deviceId) ?? { start: now, profile, count: 0, totalMs: 0, maxMs: 0 };
    gaps.count++;
    gaps.totalMs += gapMs;
    gaps.maxMs = Math.max(gaps.maxMs, gapMs);
    this._radioGaps.set(deviceId, gaps);
  }

  _flushRadioGaps(deviceId) {
    const gaps = this._radioGaps.get(deviceId);
    if (!gaps) return;
    this._radioGaps.delete(deviceId);
    this._logEvent?.('info', 'fitness.ant.radio_gaps', {
      deviceId, profile: gaps.profile, count: gaps.count, totalMs: gaps.totalMs, maxMs: gaps.maxMs
    });
  }

  /** The beat gate withholding a value from a strap that is still sending. */
  _noteBeatFrozen(deviceId, frozen, now, stamp) {
    const spell = this._beatFrozen.get(deviceId);
    if (frozen) {
      if (spell) { spell.packets++; return; }
      this._beatFrozen.set(deviceId, { start: now, packets: 1 });
      console.log(`[${stamp}] ${deviceId} HR withheld: packets arriving, beat count not advancing`);
      return;
    }
    if (!spell) return;
    this._beatFrozen.delete(deviceId);
    const durationMs = now - spell.start;
    console.log(`[${stamp}] ${deviceId} HR beat count moving again after ${durationMs}ms (${spell.packets} packets withheld)`);
    this._logEvent?.('info', 'fitness.ant.hr_beat_frozen', { deviceId, durationMs, packets: spell.packets });
  }

  _flushMissingPulse(deviceId, now) {
    const outage = this._missingPulse.get(deviceId);
    if (!outage) return;
    this._missingPulse.delete(deviceId);
    this._logEvent?.('info', 'fitness.ant.hr_missing', {
      deviceId, count: outage.count, durationMs: now - outage.start
    });
  }

  /** Sensors that have stopped broadcasting. Runs on a timer, not on data. */
  _sweepPresence() {
    const now = Date.now();
    for (const [deviceId, seen] of this._presence.entries()) {
      if (!allowsHomeSample(this.allowsHome, { transport: 'ant', deviceId, profile: seen.profile })) {
        this._presence.delete(deviceId);
        this._missingPulse.delete(deviceId);
        this._radioGaps.delete(deviceId);
        this._beatFrozen.delete(deviceId);
        continue;
      }
      const outage = this._missingPulse.get(deviceId);
      if (outage && now - outage.start >= 60000) this._flushMissingPulse(deviceId, now);
      const gaps = this._radioGaps.get(deviceId);
      if (gaps && now - gaps.start >= 60000) this._flushRadioGaps(deviceId);
      if (now - seen.lastSeen < this._absentAfterMs) continue;
      this._flushMissingPulse(deviceId, now);
      this._flushRadioGaps(deviceId);
      this._beatFrozen.delete(deviceId);
      this._presence.delete(deviceId);
      const silentFor = Math.round((now - seen.lastSeen) / 1000);
      console.log(`[${new Date(now).toISOString().slice(11, 19)}] ${deviceId} ${seen.profile}: SENSOR DOWN (silent ${silentFor}s)`);
      this._logEvent?.('info', 'fitness.ant.sensor_down', { deviceId, profile: seen.profile, silentMs: now - seen.lastSeen });
    }
  }

  startPresenceSweep() {
    if (this._presenceSweep) return;
    this._presenceSweep = setInterval(() => this._sweepPresence(), 5000);
    if (typeof this._presenceSweep.unref === 'function') this._presenceSweep.unref();
  }

  stopPresenceSweep() {
    if (!this._presenceSweep) return;
    clearInterval(this._presenceSweep);
    this._presenceSweep = null;
  }

  async initialize() {
    if (this.exactInventory) return this.initializeExact();
    console.log('🔍 Initializing ANT+ devices...');
    
    // First, check for USB devices that might be ANT+ dongles
    try {
      console.log('📡 Scanning for USB devices...');
      const { stdout } = await execAsync('lsusb | grep -i "dynastream\\|ant"');
      if (stdout.trim()) {
        console.log('✅ Found ANT+ devices:');
        const lines = stdout.trim().split('\n');
        lines.forEach((line, index) => {
          console.log(`  Device ${index}: ${line}`);
        });
      } else {
        console.log('⚠️  No ANT+ dongles detected in USB devices');
      }
    } catch (error) {
      console.log('📋 USB device scan: No ANT+ dongles found or lsusb not available');
    }

    // Try to initialize multiple ANT+ hardware devices
    let successCount = 0;
    try {
      const { AntDevice } = require('incyclist-ant-plus/lib/bindings/index.js');
      
      if (process.env.DAYSIDE_ANT_HEALTH && !this.stopHealth && !process.env.FITNESS_RECORDING_ANT_MODE) {
        const usb = createRequire(require.resolve('incyclist-ant-plus/lib/bindings/index.js'))('usb');
        this.stopHealth = publishRadios(process.env.DAYSIDE_ANT_HEALTH, this.radios, request =>
          attachRadio(request, AntDevice, usb, this.radios, this.devices, async (d, i) => {
            const scanning = await this.setupSensorScanning(d, i);
            this.startPresenceSweep();
            return scanning;
          }),
        () => dropUnplugged(this.radios, this.devices, AntDevice.devices),
        { ready: () => this.initialized });
      }
      // Try to open multiple devices (typically 0, 1, 2...)
      const sticks = new AntDevice({}).getDevices();
      for (let deviceIndex = 0; deviceIndex < 4; deviceIndex++) {
        try {
          console.log(`🔌 Attempting to open ANT+ device ${deviceIndex}...`);
          const device = await openStick(AntDevice, sticks, deviceIndex);
          
          if (device) {
            this.devices.set(deviceIndex, device);
            console.log(`✅ ANT+ device ${deviceIndex} opened successfully!`);
            successCount++;
          } else {
            console.log(`⚠️  ANT+ device ${deviceIndex} failed to open`);
          }
        } catch (deviceError) {
          console.log(`⚠️  ANT+ device ${deviceIndex} not available: ${deviceError.message}`);
          // Continue trying other devices
        }
      }
      
      if (successCount > 0) {
        console.log(`✅ Successfully initialized ${successCount} ANT+ device(s)`);
        console.log('📡 Starting real ANT+ device scanning...');
        this.startScanning();
        return true;
      } else {
        throw new Error('No ANT+ devices could be opened');
      }
    } catch (error) {
      console.log('❌ ANT+ hardware initialization failed:', error.message);
      console.log('🔍 Error details:', error);
      console.log('💡 ANT+ functionality disabled - continuing without ANT+ monitoring');
      
      // Clear device references to prevent further ANT+ operations
      this.devices.clear();
      return false;
    } finally {
      // Until now a request could open a stick this method is still opening.
      this.initialized = true;
    }
  }

  startScanning() {
    if (this.devices.size === 0) {
      console.log('⚠️  No ANT+ devices available - skipping sensor scanning');
      return;
    }
    
    console.log(`📡 Starting ANT+ sensor scan on ${this.devices.size} device(s)...`);
    
    // Scan with all available devices and attach all sensors dynamically
    this.scanForAllSensors();
    
    console.log('🛰️  Scanning for ANT+ devices - waiting for broadcasts...');
    this.startPresenceSweep();
  }

  async scanForAllSensors() {
    if (this.devices.size === 0) {
      console.log('⚠️  No ANT+ devices available - cannot scan for sensors');
      return;
    }
    
    // All at once, because a stick that does not answer takes five seconds to give up on.
    await Promise.all([...this.devices].map(async ([deviceIndex, device]) => {
      try {
        console.log(`🔗 Setting up scanning on ANT+ device ${deviceIndex}...`);
        const scanning = await this.setupSensorScanning(device, deviceIndex);
        // The watcher asks for it again. Without the watcher, keep what there is.
        if (scanning === false && this.stopHealth && this.devices.get(deviceIndex) === device) {
          const { AntDevice } = require('incyclist-ant-plus/lib/bindings/index.js');
          releaseStick(deviceIndex, this.radios, this.devices, AntDevice.devices);
        }
      } catch (error) {
        console.error(`❌ Failed to setup scanning on device ${deviceIndex}:`, error.message);
      }
    }));
  }

  /** Returns whether the stick is scanning, whatever else went wrong. */
  async setupSensorScanning(device, deviceIndex, sensorClasses) {
    let scanning = false;
    try {
      // Dynamically import all available sensor classes from incyclist-ant-plus
      const ant = sensorClasses ?? require('incyclist-ant-plus');
      
      console.log(`🔗 Getting ANT+ channel for device ${deviceIndex}...`);
      const channel = device.getChannel();
      console.log(`✅ ANT+ channel reserved for device ${deviceIndex}`);

      let ready = false;
      const { unregister, detect, handleData } = this.createSourceHandler(deviceIndex, {
        key: `ant:${deviceIndex}`, ready: () => ready, acquireHomeSource: this.acquireHomeSource,
      });
      if (unregister) {
        const release = () => { unregister(); this.releaseReceivers.delete(release); };
        this.releaseReceivers.add(release);
        channel.once('close', release);
        channel.once('error', release);
        device.once?.('disconnect', release);
      }
      const node = usbNode(device.device);
      // Kept here because another stick can have this place by the time the scanner answers.
      const own = node && this.stopHealth ? radio(node, channel, device) : null;
      if (own) this.radios.set(deviceIndex, own);
      channel.on('detect', detect);
      channel.on('data', (profile, deviceId, data) => handleData(profile, deviceId, data));

      // Attach all available sensors dynamically (without hardcoding names)
      const sensorEntries = Object.entries(ant)
        .filter(([name, ctor]) => typeof ctor === 'function' && /Sensor$/.test(name));

      if (sensorEntries.length === 0) {
        console.log(`⚠️  No sensor classes found in incyclist-ant-plus export; proceeding with raw scanner`);
      } else {
        for (const [name, SensorClass] of sensorEntries) {
          try {
            const sensorInstance = new SensorClass();
            channel.attach(sensorInstance);
            console.log(`🔗 Attached ${name} on device ${deviceIndex}`);
          } catch (attachErr) {
            console.log(`⚠️  Failed to attach ${name} on device ${deviceIndex}: ${attachErr.message}`);
          }
        }
      }
      
      console.log(`🔍 Starting ANT+ scanner for device ${deviceIndex}...`);
      console.log(`💡 Device ${deviceIndex} ready for ANT+ devices!`);
      
      // Start scanning (indefinitely)
      const started = await channel.startScanner();
      own?.start(started);
      if (started === false) throw new Error('ANT+ scanner did not start');
      scanning = true;
      ready = true;
      unregister?.changed();
      await unregister?.resumeHomeInputs();
      console.log(`✅ Scanning active on device ${deviceIndex} - waiting for broadcasts...`);
      return true;
    } catch (error) {
      console.error(`❌ Sensor setup failed on device ${deviceIndex}:`, error.message);
      console.log(`💡 ANT+ scanning disabled on device ${deviceIndex} due to initialization failure`);
      return scanning;
    }
  }

  /** Handles one receiver's frames: home delivery, or the take that fences the sensor. */
  createSourceHandler(deviceIndex, { key, ready, acquireHomeSource, sensorKind, canRenew }) {
    // An exact channel names its sensor, so its diagnostics stay out of the logs.
    const exact = Boolean(sensorKind);
    const report = !exact;
    // Track detected devices
    const detectedDevices = new Map();
    const recordingCounters = new Map();
    const unregister = this.registerReceiver?.({
      transport: 'ant', key, ready, sensorKind, canRenew,
      ...(acquireHomeSource && {
        // The producer opens a source-scoped subscription and retains its
        // callback when it queues an observation. The wildcard scanner
        // cannot relabel any of its earlier frames with this authority.
        acquireHomeInput: (sourceKey, acquisition, signal) => {
          const deviceId = Number(sourceKey.slice(4));
          return acquireHomeSource({ deviceIndex, deviceId, signal, observe: (profile, data) =>
            source.handleData(profile, deviceId, data, acquisition) });
        },
      }),
      discardRecordingState: keys => {
        for (const sourceKey of keys) {
          const deviceId = Number(sourceKey.slice(4));
          for (const state of [detectedDevices, recordingCounters, this._presence, this._missingPulse, this._radioGaps, this._beatFrozen]) state.delete(deviceId);
          for (const gate of [this._cadenceGate, this._hrBeatGate, this._hrSpikeGate]) gate.forget(deviceId);
          for (const cache of [this._lastBroadcast, this._lastLogTime]) {
            for (const entry of cache.keys()) if (entry.startsWith(`${deviceId}-`)) cache.delete(entry);
          }
        }
      },
    });

    function advancingRecordingCounter(deviceId, grant, kind, counter) {
      if (counter === null) return false;
      const grantId = grant.acquisition.grantId;
      const previous = recordingCounters.get(deviceId);
      if (previous?.grantId !== grantId) {
        recordingCounters.set(deviceId, { grantId, counter });
        return false;
      }
      if (!recordingAntCounterAdvances(kind, previous.counter, counter)) return false;
      previous.counter = counter;
      return true;
    }

    function measureForTake(profile, deviceId, data, grant) {
      const measuredAt = Date.now();
      if (profile === 'HR') {
        const kind = 'heart-rate';
        const counter = normalizeRecordingAntCounter(kind, data?.BeatCount);
        if (advancingRecordingCounter(deviceId, grant, kind, counter)) {
          return { kind, measuredAt, counter, values: { bpm: data?.ComputedHeartRate ?? data?.heartRate } };
        }
      } else if (profile === 'CAD') {
        const kind = 'cadence';
        const counter = normalizeRecordingAntCounter(kind, data?.CumulativeCadenceRevolutionCount);
        if (advancingRecordingCounter(deviceId, grant, kind, counter)) {
          return { kind, measuredAt, counter, values: { rpm: data?.CalculatedCadence ?? data?.cadence } };
        }
      }
      return null;
    }

    const source = {
      unregister,

      // Enhanced event listeners with more detail (like hardware diagnostic)
      detect: (profile, deviceId) => {
        if (!allowsHomeSample(this.allowsHome, { transport: 'ant', profile, deviceId })) return;
        const timestamp = new Date().toISOString().split('T')[1].slice(0, -5);
        
        console.log(`[${timestamp}] DETECTED ${deviceId} ${profile} (Dongle ${deviceIndex})`);
        
        if (!detectedDevices.has(deviceId)) {
          detectedDevices.set(deviceId, {
            profile: profile,
            firstSeen: timestamp,
            dataPackets: 0,
            dongleIndex: deviceIndex
          });
        }
      },

      handleData: (profile, deviceId, data, acquisition) => {
        const origin = { transport: 'ant', profile, deviceId, receiverRegistration: unregister, acquisition };
        const admission = this.homeAdmission ? this.homeAdmission(origin) : allowsHomeSample(this.allowsHome, origin);
        if (!admission) {
          if (!acquisition || exact) this.projectRecordingSample?.(unregister, origin, grant => measureForTake(profile, deviceId, data, grant));
          return;
        }
        const timestamp = new Date().toISOString().split('T')[1].slice(0, -5);

        // Update device data packet count
        if (detectedDevices.has(deviceId)) {
          detectedDevices.get(deviceId).dataPackets++;
        }

        // Extract key metrics for logging (avoid raw buffer spam)
        const packetHr = data.ComputedHeartRate ?? data.heartRate ?? null;
        // Beat-gate first: a value on a beat count that is not advancing (wake-up
        // replay, lost contact) is not a heartbeat, whatever its magnitude.
        let rawHr = packetHr;
        let frozen = false;
        if (packetHr !== null) {
          const beat = this._hrBeatGate.gate(deviceId, {
            heartRate: packetHr,
            beatCount: data.BeatCount,
            beatTime: data.BeatTime,
            now: Date.now()
          });
          frozen = beat.withheld === 'frozen';
          rawHr = beat.hr;
          if (rawHr === null) {
            if ('ComputedHeartRate' in data) data.ComputedHeartRate = null;
            if ('heartRate' in data) data.heartRate = null;
          }
          if (report && beat.openedAfterMs !== undefined) {
            console.log(`[${timestamp}] ${deviceId} HR beat-gate open after ${beat.openedAfterMs}ms (wake; first value ${packetHr} bpm)`);
          }
          if (report && beat.resumedAfterMs !== undefined) {
            console.log(`[${timestamp}] ${deviceId} HR beat-gate kept open across a ${beat.resumedAfterMs}ms gap (beats counted through it; ${packetHr} bpm)`);
          }
          if (report) this._noteBeatFrozen(deviceId, beat.withheld === 'frozen', Date.now(), timestamp);
        }
        if (packetHr === 0) {
          const now = Date.now();
          const outage = this._missingPulse.get(deviceId) ?? { start: now, count: 0 };
          outage.count++;
          if (report) this._missingPulse.set(deviceId, outage);
          if (now - outage.start >= 60000) this._flushMissingPulse(deviceId, now);
          rawHr = null;
          if ('ComputedHeartRate' in data) data.ComputedHeartRate = null;
          if ('heartRate' in data) data.heartRate = null;
        }
        // Reject physiologically implausible HR (phantom straps / bike sensors
        // leaking a junk HR page). Strip it from `data` so downstream consumers
        // (the app's DeviceManager) never see the ghost reading.
        const hr = (rawHr !== null && rawHr >= this._minHr && rawHr <= this._maxHr)
          ? rawHr
          : null;
        if (rawHr !== null && hr === null) {
          if ('ComputedHeartRate' in data) data.ComputedHeartRate = null;
          if ('heartRate' in data) data.heartRate = null;
          if (report) console.log(`[${timestamp}] ${deviceId} HR rejected: ${rawHr} bpm outside ${this._minHr}-${this._maxHr}`);
          if (report) this._logEvent?.('warn', 'fitness.ant.hr_range_rejected', {
            deviceId, hr: rawHr, min: this._minHr, max: this._maxHr, raw: rawHrFields(data)
          });
        }
        // Spike gate last: only a value that is a heartbeat and in range can
        // be implausible. Every verdict but a plain accept is logged
        // UNTHROTTLED — the 1 Hz line below is how a 2026-10-22 spike slipped
        // between log lines and could never be proven.
        const spike = packetHr === 0 ? { verdict: null } : this._hrSpikeGate.gate(deviceId, {
          heartRate: hr,
          now: Date.now(),
          beatCount: Number.isFinite(data.BeatCount) ? data.BeatCount : null,
          rangeRejected: rawHr !== null && hr === null
        });
        if (report && (spike.verdict === 'held' || spike.verdict === 'confirmed' || spike.verdict === 'rejected')) {
          const raw = rawHrFields(data);
          console.log(`[${timestamp}] ${deviceId} HR spike ${spike.verdict}: held ${spike.heldHr} bpm, previous ${spike.previousHr} bpm (${spike.previousAgeMs}ms ago) raw=${JSON.stringify(raw)}`);
          this._logEvent?.(spike.verdict === 'confirmed' ? 'info' : 'warn', `fitness.ant.hr_spike_${spike.verdict}`, {
            deviceId, hr: spike.hr, heldHr: spike.heldHr, previousHr: spike.previousHr,
            previousAgeMs: spike.previousAgeMs, raw
          });
        }
        this.radios.get(deviceIndex)?.packet(profile, deviceId, packetHr === null ? null
          : frozen ? 'frozen'
          : hr === null || ['held', 'duplicate'].includes(spike.verdict) ? 'invalid' : 'accepted');
        if (spike.verdict === 'duplicate') return; // the other dongle's copy of a held packet
        if (spike.verdict === 'held') {
          if ('ComputedHeartRate' in data) data.ComputedHeartRate = null;
          if ('heartRate' in data) data.heartRate = null;
          // Not a "no reading" either: drop the packet, so the app keeps the
          // strap's last accepted value instead of seeing a null blip.
          return;
        }
        if (hr !== null) this._flushMissingPulse(deviceId, Date.now());
        const rawCadence = data.CalculatedCadence ?? data.cadence ?? null;
        const revolutionCount = Number.isFinite(data.CumulativeCadenceRevolutionCount)
          ? data.CumulativeCadenceRevolutionCount
          : null;
        const power = data.InstantaneousPower ?? data.power ?? null;

        // Multi-dongle deduplication: skip if another dongle already sent
        // identical data for this sensor within the dedup window
        const dedupeKey = `${deviceId}-${profile}`;
        const now = Date.now();

        // Revolution-gate the cadence: zero it if the crank has stalled even though
        // the sensor keeps broadcasting a non-zero held CalculatedCadence.
        const cadence = this._cadenceGate.gate(deviceId, {
          calculatedCadence: rawCadence,
          revolutionCount,
          now
        });
        // Make downstream consumers (the app's DeviceManager) see the gated value.
        if (cadence !== null) data.CalculatedCadence = cadence;
        if (report && rawCadence !== null && rawCadence > 0 && cadence === 0) {
          console.log(`[${timestamp}] ${deviceId} cadence revolution-stall → 0 (was ${Math.round(rawCadence)}, revs=${revolutionCount})`);
        }

        const lastBroadcast = this._lastBroadcast.get(dedupeKey);

        if (lastBroadcast && (now - lastBroadcast.ts) < this._dedupeWindowMs) {
          // Within dedup window - check if data is identical
          if (lastBroadcast.hr === hr &&
              lastBroadcast.cadence === cadence &&
              lastBroadcast.power === power) {
            return; // Skip duplicate from other dongle
          }
        }

        // Update last broadcast tracking
        this._lastBroadcast.set(dedupeKey, { ts: now, hr, cadence, power });

        // Presence: the arrival/departure trail this bridge never kept.
        if (report) this._notePresence(deviceId, profile, now);

        // Only log meaningful changes (throttle to reduce spam)
        const lastLog = this._lastLogTime.get(dedupeKey) || 0;

        // Log at most once per second per device
        if (report && now - lastLog > 1000) {
          this._lastLogTime.set(dedupeKey, now);

          // Build compact log line
          const metrics = [];
          if (hr) metrics.push(`HR:${hr}`);
          if (cadence !== null) metrics.push(`CAD:${Math.round(cadence)}`);
          if (revolutionCount !== null) metrics.push(`REV:${revolutionCount}`);
          if (power) metrics.push(`PWR:${power}`);

          if (metrics.length > 0) {
            console.log(`[${timestamp}] ${deviceId} ${profile}: ${metrics.join(' ')}`);
          }
        }

        this.broadcastFitnessData({
          type: 'ant',
          profile,
          deviceId,
          dongleIndex: deviceIndex,
          data
        }, origin);
      },
    };
    return source;
  }

  async initializeExact() {
    const hardware = this.antHardware ?? loadExactHardware();
    for (const { deviceIndex, sources } of this.exactInventory) {
      let device;
      try {
        device = hardware.createDevice(deviceIndex);
        if (await device.open() !== true) continue;
        const pool = createExactAntSources({ device, equipment: sources, profiles: hardware.profiles, commands: hardware.commands });
        this.devices.set(deviceIndex, device);
        this.exactPools.push(pool);
        for (const { deviceId, profile } of sources) {
          const onUnexpectedClose = () => unregister?.invalidate();
          const { unregister, handleData } = this.createSourceHandler(deviceIndex, {
            key: `ant:device:${deviceId}`,
            ready: () => pool.isLive(deviceId),
            sensorKind: profile === 'HR' ? 'heart-rate' : 'cadence',
            canRenew: () => pool.canRenew(deviceId),
            acquireHomeSource: ({ deviceId, signal, observe }) => pool.acquire(deviceId, observe, { signal, onUnexpectedClose }),
          });
          if (unregister) this.releaseReceivers.add(unregister);
          try {
            await pool.acquire(deviceId, (actualProfile, data) => handleData(actualProfile, deviceId, data), { onUnexpectedClose });
            unregister?.changed();
            await unregister?.resumeHomeInputs();
          } catch {
            this._logEvent?.('warn', 'fitness.ant.exact_source_unavailable');
          }
        }
      } catch {
        if (device && !this.devices.has(deviceIndex)) await device.close().catch(() => {});
        this._logEvent?.('warn', 'fitness.ant.exact_receiver_unavailable');
      }
    }
    return this.devices.size > 0;
  }

  broadcastFitnessData(data, origin) {
    const message = {
      topic: 'fitness',
      source: 'fitness',
      type: data.type || 'ant',
      timestamp: new Date().toISOString(),
      ...data
    };

    // Call the broadcast callback
    if (this.broadcastCallback) {
      this.broadcastCallback(message, origin);
    }
  }

  // Cleanup method
  async cleanup() {
    this.stopPresenceSweep();
    for (const id of this._missingPulse.keys()) {
      if (allowsHomeSample(this.allowsHome, { transport: 'ant', deviceId: id })) this._flushMissingPulse(id, Date.now());
    }
    for (const id of [...this._radioGaps.keys()]) {
      if (allowsHomeSample(this.allowsHome, { transport: 'ant', deviceId: id })) this._flushRadioGaps(id);
    }
    this.stopHealth?.();
    this.stopHealth = null;
    this.radios.clear();
    for (const release of this.releaseReceivers) release();
    this.releaseReceivers.clear();
    await Promise.all(this.exactPools.splice(0).map(pool => pool.close()));
    for (const [deviceIndex, device] of this.devices) {
      try {
        await device.close();
        console.log(`✅ ANT+ device ${deviceIndex} closed successfully`);
      } catch (error) {
        console.error(`❌ Error closing ANT+ device ${deviceIndex}:`, error.message);
      }
    }
    this.devices.clear();
    this._lastBroadcast.clear();
    this._lastLogTime.clear();
  }

  getStatus() {
    return {
      initialized: this.devices.size > 0,
      devices_connected: this.devices.size,
      device_indices: Array.from(this.devices.keys()),
      sensors_active: this.sensors.size
    };
  }
}
