/**
 * BLE (Bluetooth Low Energy) Manager
 * Handles Bluetooth devices with pluggable decoders
 */

import { allowsHomeSample } from "./dataPathHealth.mjs";
import { observationTime, readHelperMessages, recordingHeartRate, trackConnection } from './bleRecordingInput.mjs';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { readFileSync } from 'fs';
import { RenphoJumpropeDecoder } from "./decoders/jumprope.mjs";
import { BleHeartRateDecoder } from "./decoders/heart_rate.mjs";
import { PunchingBallDecoder } from "./decoders/punching_ball.mjs";
import { PunchingBallTelemetry } from "./punchingBallTelemetry.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// BLE devices are household configuration, never code. They come from the
// app's fitness config: every `equipment` entry with a `ble` address and a
// `type` that has a decoder (see devicesFromEquipment). With no such entry
// (or the app unreachable at boot) an optional host-local file mounted at
// config/ble-devices.json is used, shaped
//   { <key>: { name, address, type, characteristic? } }
// The GATT characteristic belongs to the decoder; config may override it.
const LOCAL_DEVICE_FILE = join(__dirname, '../config/ble-devices.json');

export function loadLocalDeviceFile(path = LOCAL_DEVICE_FILE, { redact = false } = {}) {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(...(redact ? ['⚠️  Could not read BLE device file'] : ['⚠️  Could not read BLE device file:', error.message]));
    return {};
  }
}

function deviceEntry(key, { name, address, type, characteristic }) {
  const Decoder = DECODER_MAP[type];
  const gatt = characteristic || Decoder?.CHARACTERISTIC;
  if (!address || !Decoder || !gatt) return null;
  return { name: name || key, address: String(address), characteristic: String(gatt), type };
}

/**
 * Keep only entries a monitor can run: an address and a type with a decoder.
 * A recording collector asks for `redact`: rejected entries are only counted.
 */
export function normalizeDeviceMap(devices, { redact = false } = {}) {
  const out = {};
  if (!devices || typeof devices !== 'object' || Array.isArray(devices)) return out;
  let rejected = 0;
  for (const [key, cfg] of Object.entries(devices)) {
    const readable = !redact || typeof cfg?.address === 'string';
    const entry = readable && cfg && typeof cfg === 'object' ? deviceEntry(key, cfg) : null;
    if (entry) out[key] = entry;
    else if (redact) rejected += 1;
    else console.warn(`⚠️  Skipping BLE device "${key}": needs an address and a type with a decoder`);
  }
  if (rejected) console.warn(`⚠️  Skipped invalid BLE device entries: ${rejected}`);
  return out;
}

/** Fitness-config equipment entries with a `ble` address become monitored devices, keyed by id. */
export function devicesFromEquipment(equipment) {
  const out = {};
  for (const item of Array.isArray(equipment) ? equipment : []) {
    if (!item?.ble || !item.id) continue;
    const entry = deviceEntry(item.id, {
      name: item.name, address: item.ble, type: item.type, characteristic: item.ble_characteristic,
    });
    if (entry) out[item.id] = entry;
    else console.warn(`⚠️  BLE equipment "${item.id}" (type ${item.type}) has an address but no decoder for its type - not monitored`);
  }
  return out;
}

// Monitor pacing for decoders that do not declare their own (static MONITOR):
// a fixed 5 s wait between looks, and the BlueZ cache step before each scan.
const DEFAULT_MONITOR = { backoffMinS: 5, backoffMaxS: 5, clearBluezCache: true };

// Monitor supervision. A monitor prints a line at least every ~10 s (a status,
// a notification, or an "alive" heartbeat on an idle link). One that stays
// silent past MONITOR_STALL_MS is hung inside a BlueZ call: it is killed and a
// fresh one started. A monitor that exits on its own is started again too;
// only stopMonitoring/cleanup end one for good.
const MONITOR_STALL_MS = 45_000;
const MONITOR_RESPAWN_DELAY_MS = 2_000;
const MONITOR_WATCHDOG_INTERVAL_MS = 5_000;
// A running monitor silent this long is reported as stuck (the watchdog kills
// it later, at stallMs). It must outlast the monitor's longest expected
// silence: after "connecting" the script waits up to its 30 s connect timeout
// (CONNECT_TIMEOUT_S) printing nothing, and that is a slow connect, not a hang.
const MONITOR_STUCK_MS = 35_000;
// Monitor status lines that mean the link to the device is up.
const LINK_UP = new Set(['connected', 'listening']);

// Device types whose monitor gets its own telemetry (stdout lines + store events)
const TELEMETRY_MAP = {
  'punching_ball': PunchingBallTelemetry
};

// Map device types to their decoders
const DECODER_MAP = {
  'jumprope': RenphoJumpropeDecoder,
  'heart_rate': BleHeartRateDecoder,
  'punching_ball': PunchingBallDecoder
};

export function registeredTypes() {
  return Object.keys(DECODER_MAP);
}

function normalizeBleAddress(address) {
  return typeof address === 'string' && address.trim() ? address.trim().toUpperCase() : null;
}

export class BLEManager {
  /**
   * `allowsHome`, `registerReceiver`, `projectRecordingSample` and
   * `recordingActive` come from the recording receiver control. Without them
   * every device goes to home. While a take is active, log lines that cannot
   * be tied to a home device name no user or device.
   */
  constructor(broadcastCallback, {
    allowsHome, registerReceiver, projectRecordingSample, recordingActive = () => Boolean(allowsHome),
    logEvent = null, spawn: spawnFn = spawn, now = () => Date.now(),
    stallMs = MONITOR_STALL_MS, respawnDelayMs = MONITOR_RESPAWN_DELAY_MS, watchdog = true,
  } = {}) {
    Object.assign(this, { allowsHome, registerReceiver, projectRecordingSample, recordingActive });
    this.logEvent = typeof logEvent === 'function' ? logEvent : null;
    this.spawnProcess = spawnFn;
    this.now = now;
    this.stallMs = stallMs;
    this.respawnDelayMs = respawnDelayMs;
    this.watchdogEnabled = watchdog;
    this.watchdogTimer = null;
    this.monitorState = new Map(); // device address -> { key, lastLineAt, deliberate, restarts }
    this.telemetry = new Map(); // device address -> telemetry (types in TELEMETRY_MAP)
    this.devices = new Map(); // Map of device address -> device info
    this.activeMonitors = new Map(); // Map of device address -> python process
    this.decoders = new Map(); // Map of device address -> decoder
    this.broadcastCallback = broadcastCallback;
    this.initialized = false;

    // HR scan mode state
    this.hrScanProcess = null;
    this.hrDecoders = new Map();   // userId -> BleHeartRateDecoder
    this.hrMatched = new Map();    // deviceAddress -> userId
    this.bleUsers = [];            // configured BLE HR user ids
    this.bleAddressUsers = new Map(); // normalized address -> userId (explicit pins)
    this.unknownHRLogged = new Set(); // addresses already reported as unknown

    this.knownDevices = {};        // device key -> { name, address, characteristic, type }
    this.deviceSource = 'none';
  }

  /**
   * Set the devices to monitor from the app's fitness-config equipment; with
   * none there, the host-local file is used. Returns the device keys.
   */
  configureDevices(equipment, localDevices = loadLocalDeviceFile(undefined, { redact: this.recordingActive() })) {
    const fromApp = devicesFromEquipment(equipment);
    if (Object.keys(fromApp).length) {
      this.knownDevices = fromApp;
      this.deviceSource = 'app-config';
    } else {
      this.knownDevices = normalizeDeviceMap(localDevices, { redact: this.recordingActive() });
      this.deviceSource = Object.keys(this.knownDevices).length ? 'local-file' : 'none';
    }
    const keys = Object.keys(this.knownDevices);
    const reported = Object.entries(this.knownDevices).filter(([, d]) => this._isHome(d.address));
    console.log(`✅ BLE devices configured from ${this.deviceSource}: ${reported.map(([key]) => key).join(', ') || 'none'}`);
    for (const [key, d] of reported) {
      console.log(`   • ${key}: type=${d.type} address=${d.address} characteristic=${d.characteristic}`);
    }
    this.logEvent?.('info', 'fitness.ble.devices_configured', {
      source: this.deviceSource,
      devices: reported.map(([key, d]) => ({ key, type: d.type, address: d.address })),
    });
    return keys;
  }

  /**
   * The app's config arrived after a start on the local file (the server was
   * down): its devices take over. A device already watched at the same
   * address keeps its monitor; one the app no longer lists is stopped.
   * Returns the new keys, or null when the app names no BLE equipment.
   */
  async adoptAppEquipment(equipment) {
    const fromApp = devicesFromEquipment(equipment);
    if (!Object.keys(fromApp).length) return null;
    const wanted = new Set(Object.values(fromApp).map((d) => d.address));
    for (const address of [...this.activeMonitors.keys()]) {
      if (!wanted.has(address)) await this.stopMonitoring(address);
    }
    const keys = this.configureDevices(equipment);
    await this.startAllMonitoring();
    return keys;
  }

  /** Whether this device's frames and diagnostics belong to home (always, without a recording receiver). */
  _isHome(address, extra) {
    return allowsHomeSample(this.allowsHome, { transport: 'ble', address, ...extra });
  }

  /** Start a monitor for every configured device. */
  async startAllMonitoring() {
    const results = {};
    for (const key of Object.keys(this.knownDevices)) {
      results[key] = await this.startMonitoring(key);
    }
    return results;
  }

  async initialize() {
    console.log('🔍 Initializing BLE devices...');
    
    try {
      // Check if Bluetooth is available
      const { exec } = await import('child_process');
      const { promisify } = await import('util');
      const execAsync = promisify(exec);
      
      try {
        const { stdout } = await execAsync('hciconfig 2>/dev/null || echo "no-hci"');
        if (stdout.includes('no-hci')) {
          console.log('⚠️  No Bluetooth adapter found');
          return false;
        }
        console.log('✅ Bluetooth adapter detected');
      } catch (error) {
        console.log('⚠️  Could not check Bluetooth status:', error.message);
      }

      // Check if bleak is available
      try {
        const { stdout } = await execAsync('python3 -c "import bleak" 2>&1');
        console.log('✅ Python bleak library available');
        this.initialized = true;
        return true;
      } catch (error) {
        console.log('❌ Python bleak library not installed');
        console.log('💡 Install with: pip3 install bleak');
        return false;
      }
    } catch (error) {
      console.log('❌ BLE initialization failed:', error.message);
      return false;
    }
  }

  async startMonitoring(deviceKey) {
    const deviceConfig = Object.hasOwn(this.knownDevices, deviceKey) ? this.knownDevices[deviceKey] : null;
    if (!deviceConfig) {
      console.error(this.recordingActive() ? '❌ Unknown device' : `❌ Unknown device: ${deviceKey}`);
      return false;
    }
    // Checked at each line: a take can fence the device while it is monitored.
    const reports = () => this._isHome(deviceConfig.address);

    if (this.activeMonitors.has(deviceConfig.address)) {
      if (reports()) console.log(`⚠️  Already monitoring ${deviceConfig.name}`);
      return true;
    }

    if (reports()) console.log(`📱 Starting BLE monitor for ${deviceConfig.name}...`);

    // Get the appropriate decoder for this device type
    const DecoderClass = DECODER_MAP[deviceConfig.type];
    if (!DecoderClass) {
      console.error(`❌ No decoder found for device type: ${deviceConfig.type}`);
      return false;
    }

    const previous = this.monitorState.get(deviceConfig.address);
    // A device that counts for itself keeps its decoder through a supervised
    // restart: what it counted meanwhile shows in its next counter.
    const decoder = previous?.decoder ?? new DecoderClass();
    this.decoders.set(deviceConfig.address, decoder);
    const monitored = { ...deviceConfig, key: deviceKey };
    // Keep per-device retry totals through supervised process replacement.
    const telemetry = previous?.telemetry ?? this.createTelemetry(monitored);
    if (telemetry) {
      this.telemetry.set(deviceConfig.address, telemetry);
      telemetry.onMonitorStarted();
    }

    const pythonScript = this.generateMonitorScript(deviceConfig);
    
    const pythonProcess = this.spawnProcess('python3', ['-c', pythonScript], {
      stdio: ['pipe', 'pipe', 'pipe']
    });
    const state = { telemetry, key: deviceKey, process: pythonProcess, lastLineAt: this.now(), link: 'scanning', deliberate: false, restarts: previous?.restarts ?? 0 };
    this.monitorState.set(deviceConfig.address, state);

    let connection = null;
    const release = this.registerReceiver?.({
      transport: 'ble', address: deviceConfig.address, key: `ble:${deviceConfig.address.toLowerCase()}`, connection: () => connection,
      discardRecordingState: (keys) => { if (keys.length) decoder.reset?.(); },
    });
    const updateConnection = (current) => {
      if (current === connection) return;
      connection = current;
      release?.changed();
    };

    let lastStatus = null; // Track last status to avoid spam
    let pending = ''; // a notification line may arrive split across chunks

    const receive = (message) => {
      if (message.type === 'data' || LINK_UP.has(message.status)) state.link = 'connected';
      else if (message.status && message.status !== 'alive' && message.status !== 'fatal') state.link = 'scanning';
      if (!this._isHome(deviceConfig.address, message.type === 'data' && { measuredAt: observationTime(message) })) {
        this._projectMonitorSample(release, deviceConfig.address, message, decoder);
        return;
      }
      if (message.status === 'alive' || message.type === 'data') telemetry?.onHealthyLink();
      if (message.status === 'alive') return;
      if (message.status === 'fatal') {
        console.log(`⚠️  BLE monitor for ${deviceConfig.name} gave up: ${message.message}; starting a fresh one`);
        telemetry?.onStatus(message);
        this.logEvent?.('warn', 'fitness.ble.monitor_wedged', { phase: message.phase, consecutive: message.consecutive, deviceId: deviceKey, address: deviceConfig.address, message: message.message ?? null });
        return;
      }
      // Only log if status changed (devices with telemetry see every line)
      if (telemetry || message.status !== lastStatus || message.type === 'data') {
        this.routeMonitorMessage(deviceConfig.address, message, decoder);
        if (message.status) lastStatus = message.status;
      }
    };

    // A recording collector also proves which connection each line came from.
    if (release) readHelperMessages(pythonProcess.stdout, (message) => {
      state.lastLineAt = this.now();
      updateConnection(trackConnection(connection, message));
      receive(message);
    }, () => {
      state.lastLineAt = this.now();
      updateConnection(null);
    });
    else pythonProcess.stdout.on('data', (data) => {
      const text = pending + data.toString();
      const parts = text.split('\n');
      pending = parts.pop() || '';
      const lines = parts.filter(line => line.trim());

      state.lastLineAt = this.now();
      lines.forEach(line => {
        try {
          receive(JSON.parse(line));
        } catch (error) {
          // Ignore non-JSON output
        }
      });
    });

    pythonProcess.stderr.on('data', (data) => {
      const output = data.toString();
      if (reports() && !output.includes('DeprecationWarning')) {
        console.error(`❌ BLE ${deviceConfig.name} error:`, output);
      }
    });

    pythonProcess.on('close', (code) => {
      release?.();
      if (reports()) console.log(`🛑 BLE monitor for ${deviceConfig.name} stopped (code: ${code})`);
      // A newer monitor for this address already took over: leave its state alone.
      if (this.activeMonitors.get(deviceConfig.address) !== pythonProcess) return;
      this.telemetry.get(deviceConfig.address)?.stop(`monitor exited (code ${code})`);
      this.telemetry.delete(deviceConfig.address);
      const decoder = this.decoders.get(deviceConfig.address);
      if (decoder && DecoderClass.KEEPS_COUNT && !state.deliberate) {
        state.decoder = decoder;
        this.handleMessage(deviceConfig.address, { status: 'disconnected', message: 'monitor exited', wall_ms: this.now() }, decoder);
      } else if (decoder && typeof decoder.reset === 'function') {
        decoder.reset();
      }
      this.activeMonitors.delete(deviceConfig.address);
      this.decoders.delete(deviceConfig.address);
      if (state.deliberate) {
        this.monitorState.delete(deviceConfig.address);
        this._stopWatchdogIfIdle();
        return;
      }
      state.restarts += 1;
      if (reports()) console.log(`↻ BLE monitor for ${deviceConfig.name} exited (code: ${code}); starting it again in ${Math.round(this.respawnDelayMs / 1000)}s`);
      if (reports()) this.logEvent?.('warn', 'fitness.ble.monitor_restarted', { deviceId: deviceKey, address: deviceConfig.address, code, restarts: state.restarts });
      state.restartTimer = setTimeout(() => {
        if (this.monitorState.get(deviceConfig.address) !== state || state.deliberate) return;
        // A failed restart leaves nothing watching the device: drop its state
        // so it reads not-watched instead of restarting forever.
        const giveUp = () => {
          if (this.monitorState.get(deviceConfig.address) !== state) return;
          this.monitorState.delete(deviceConfig.address);
          this._stopWatchdogIfIdle();
        };
        this.startMonitoring(deviceKey).then((started) => {
          if (!started) giveUp();
        }).catch((err) => {
          if (reports()) console.error(`❌ BLE monitor restart for ${deviceConfig.name} failed:`, err?.message);
          giveUp();
        });
      }, this.respawnDelayMs);
    });

    this.activeMonitors.set(deviceConfig.address, pythonProcess);
    this._startWatchdog();
    // The config key is the equipment id the app knows; payloads carry it
    // instead of the hardware address.
    this.devices.set(deviceConfig.address, monitored);

    return true;
  }

  /**
   * One entry per configured device: what the bridge is doing about it now
   * (connected, scanning, stuck, restarting or not-watched).
   */
  getDeviceStatuses() {
    const now = this.now();
    return Object.entries(this.knownDevices).filter(([, d]) => this._isHome(d.address)).map(([equipmentId, d]) => {
      const state = this.monitorState.get(d.address);
      const running = !!state && this.activeMonitors.get(d.address) === state.process;
      let status = 'not-watched';
      if (state && (!running || state.killedAt != null)) status = 'restarting';
      else if (running && now - state.lastLineAt >= MONITOR_STUCK_MS) status = 'stuck';
      else if (running) status = state.link === 'connected' ? 'connected' : 'scanning';
      return { equipmentId, type: d.type, state: status, restarts: state?.restarts ?? 0, silentMs: running ? now - state.lastLineAt : null };
    });
  }

  /**
   * Kill any monitor that has printed nothing for stallMs (hung in BlueZ); its
   * close handler starts a fresh one. Runs every 5 s; tests call it directly.
   */
  checkMonitorHealth() {
    const now = this.now();
    for (const [address, state] of this.monitorState) {
      if (state.deliberate || this.activeMonitors.get(address) !== state.process) continue;
      const silentMs = now - state.lastLineAt;
      if (silentMs < this.stallMs) continue;
      state.lastLineAt = now; // one kill per stall
      state.killedAt = now; // reads as restarting until its exit arrives
      const reports = this._isHome(address);
      if (reports) console.log(`⚠️  BLE monitor for ${state.key} silent for ${Math.round(silentMs / 1000)}s - killing it and starting a fresh one`);
      if (reports) this.logEvent?.('warn', 'fitness.ble.monitor_stalled', { deviceId: state.key, address, silentMs });
      try { state.process.kill('SIGKILL'); } catch { /* already gone */ }
    }
  }

  _startWatchdog() {
    if (!this.watchdogEnabled || this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => this.checkMonitorHealth(), MONITOR_WATCHDOG_INTERVAL_MS);
    this.watchdogTimer.unref?.();
  }

  _stopWatchdogIfIdle() {
    if (this.watchdogTimer && this.monitorState.size === 0) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  /** Mark a monitor as ended on purpose, so its exit is not restarted. */
  _markDeliberate(address) {
    const state = this.monitorState.get(address);
    if (state) state.deliberate = true;
  }

  generateMonitorScript(deviceConfig) {
    const pacing = { ...DEFAULT_MONITOR, ...(DECODER_MAP[deviceConfig.type]?.MONITOR || {}) };
    return `
import asyncio
import subprocess
import sys
import json
import time
from datetime import datetime${this.allowsHome ? ', timezone' : ''}

try:
    from bleak import BleakClient, BleakScanner
except ImportError:
    print(json.dumps({"error": "bleak not installed"}))
    sys.exit(1)

# Reconnect pacing (per device type): the wait between looks starts at
# BACKOFF_MIN_S and doubles up to BACKOFF_MAX_S, back to the minimum after a
# link that carried data. Each device runs in its own process, so this loop
# never holds up another sensor's scanning.
# Every BlueZ await below has a hard timeout: a lost D-Bus reply must end in
# an error and a fresh look, never a monitor that waits forever. The bridge
# also kills a monitor that prints nothing for 45 s, so an idle link prints
# an "alive" heartbeat every HEARTBEAT_S.
SCAN_START_TIMEOUT_S = 10
SCAN_STOP_TIMEOUT_S = 5
SCAN_SLICE_S = 8   # a "waiting" line this often while the scan runs (also the watchdog's sign of life)
CONNECT_TIMEOUT_S = 30
NOTIFY_TIMEOUT_S = 10
DISCONNECT_TIMEOUT_S = 5
HEARTBEAT_S = 10
# A BlueZ client can wedge: every StartDiscovery then fails (seen 2026-12-18
# as InProgress, ten minutes of it). The monitor still prints, so the
# silence watchdog never fires; after this many errors in a row it exits and
# the bridge starts it again on a fresh D-Bus connection.
MAX_CONSECUTIVE_ERRORS = 5

# The adapter's own reason for each disconnect, when this host can hear it.
sys.dont_write_bytecode = True
sys.path.insert(0, ${JSON.stringify(__dirname)})
try:
    from hci_disconnects import open_watch
    hci = open_watch()
except Exception:
    hci = None

BACKOFF_MIN_S = ${pacing.backoffMinS}
BACKOFF_MAX_S = ${pacing.backoffMaxS}
CLEAR_BLUEZ_CACHE = ${pacing.clearBluezCache ? 'True' : 'False'}

TARGET_ADDRESS = "${deviceConfig.address}"
CHARACTERISTIC_UUID = "${deviceConfig.characteristic}"

def clear_bluez_cache(address):
    """Remove device from BlueZ cache to prevent stale GATT service data.
    Without this, BlueZ tries to use cached services on reconnect and the
    device rejects it, causing GATT discovery to hang indefinitely."""
    try:
        subprocess.run(["bluetoothctl", "remove", address],
                       capture_output=True, timeout=5)
    except Exception:
        pass

class TargetScanner:
    """One BlueZ discovery session, held open until the target advertises.

    Discovery is started once and left running between misses; it is stopped
    only to connect, and started again after the link ends. Starting and
    stopping discovery on every look (as this monitor once did, every second)
    races the other scanners on the adapter, and BlueZ can leave this
    client's request pending for good: every later start then fails with
    org.bluez.Error.InProgress (2026-12-18)."""

    def __init__(self):
        self.found = None
        self.event = asyncio.Event()
        self.scanner = BleakScanner(detection_callback=self._seen)
        self.running = False

    def _seen(self, device, adv):
        if device.address.upper() == TARGET_ADDRESS.upper():
            self.found = (device, adv)
            self.event.set()

    async def start(self):
        if self.running:
            return
        self.found = None
        self.event.clear()
        await asyncio.wait_for(self.scanner.start(), timeout=SCAN_START_TIMEOUT_S)
        self.running = True

    async def stop(self):
        if not self.running:
            return
        self.running = False
        try:
            await asyncio.wait_for(self.scanner.stop(), timeout=SCAN_STOP_TIMEOUT_S)
        except Exception:
            pass

    async def wait(self, timeout):
        """The target's (device, adv) once it advertises, or None after timeout (still scanning)."""
        try:
            await asyncio.wait_for(self.event.wait(), timeout=timeout)
        except asyncio.TimeoutError:
            return None
        return self.found

def advert_fields(device, adv):
    rssi = getattr(adv, "rssi", None) if adv is not None else getattr(device, "rssi", None)
    manufacturer = {}
    for company, payload in (getattr(adv, "manufacturer_data", None) or {}).items():
        manufacturer[str(company)] = bytes(payload).hex()
    return {
        "name": (getattr(adv, "local_name", None) if adv is not None else None) or device.name,
        "rssi": rssi,
        "manufacturer_data": manufacturer,
    }

async def find_and_monitor_device():
    print(json.dumps({"status": "scanning"}), flush=True)
    attempt = 0
    scan_errors = link_errors = 0
    scan = TargetScanner()

    while True:
        try:
            phase = "scan"
            if not scan.running:
                # Clear stale BlueZ cache before a scan session (devices without a bond skip it)
                if CLEAR_BLUEZ_CACHE:
                    clear_bluez_cache(TARGET_ADDRESS)
                    await asyncio.sleep(1)
                await scan.start()
            hit = await scan.wait(SCAN_SLICE_S)
            scan_errors = 0
            if not hit:
                # Still scanning: discovery stays on, no stop/start between looks.
                print(json.dumps({"status": "waiting", "message": "Device not seen yet, still scanning...", "continuous": True}), flush=True)
                continue

            device, adv = hit
            await scan.stop()
            print(json.dumps({"status": "found", **advert_fields(device, adv)}), flush=True)
            attempt += 1
            print(json.dumps({"status": "connecting", "attempt": attempt}), flush=True)

            phase = "connect"
            dropped = {"at": None}
            if hci:
                hci.begin()
            client = BleakClient(device, timeout=20.0, disconnected_callback=lambda _client: dropped.update(at=time.time() * 1000.0))
            try:
                await asyncio.wait_for(client.connect(), timeout=CONNECT_TIMEOUT_S)
                up_at = time.time() * 1000.0
                if hci:
                    hci.locate(TARGET_ADDRESS)
                print(json.dumps({"status": "connected", "wall_ms": up_at}), flush=True)
                phase = "notify"
                healthy = False

                def notification_handler(sender, data):
                    nonlocal healthy, link_errors
                    if not data:
                        return
                    healthy = True
                    link_errors = 0
                    output = {
                        "type": "data",
                        "timestamp": datetime.now(${this.allowsHome ? 'timezone.utc' : ''}).isoformat(),
                        "wall_ms": time.time() * 1000.0,
                        "mono_ms": time.monotonic() * 1000.0,
                        "data": list(data)
                    }
                    print(json.dumps(output), flush=True)

                # Notify only: nothing is ever written to the device.
                await asyncio.wait_for(client.start_notify(CHARACTERISTIC_UUID, notification_handler), timeout=NOTIFY_TIMEOUT_S)
                print(json.dumps({"status": "listening"}), flush=True)

                last_beat = time.monotonic()
                while client.is_connected:
                    await asyncio.sleep(1)
                    if client.is_connected and time.monotonic() - last_beat >= HEARTBEAT_S:
                        healthy = True
                        link_errors = 0
                        print(json.dumps({"status": "alive"}), flush=True)
                        last_beat = time.monotonic()

                # The loop looks once a second; the callback knows when it happened.
                down_at = dropped["at"] or time.time() * 1000.0
                print(json.dumps({"status": "disconnected", "message": "Device disconnected, will retry...", "wall_ms": down_at,
                                  "link_ms": max(0, round(down_at - up_at)), "reason_code": hci.reason() if hci else None}), flush=True)
                if not healthy:
                    raise ConnectionError("Disconnected before notification or heartbeat")
                attempt = 0
            finally:
                try:
                    await asyncio.wait_for(client.disconnect(), timeout=DISCONNECT_TIMEOUT_S)
                except Exception:
                    pass

        except Exception as e:
            message = str(e) or type(e).__name__
            await scan.stop()
            if phase == "scan":
                scan_errors += 1
                consecutive = scan_errors
            else:
                link_errors += 1
                consecutive = link_errors
            failure = {"phase": phase, "consecutive": consecutive}
            if phase != "scan":
                failure["reason_code"] = hci.reason() if hci else None
            if consecutive >= MAX_CONSECUTIVE_ERRORS:
                print(json.dumps({"status": "fatal", **failure, "message": f"{consecutive} errors in a row: {message}"}), flush=True)
                sys.exit(3)
            backoff = min(BACKOFF_MAX_S, BACKOFF_MIN_S * 2 ** (consecutive - 1))
            print(json.dumps({"status": "error", **failure, "message": message, "retry": True, "retry_s": backoff}), flush=True)
            await asyncio.sleep(backoff)
            continue

if __name__ == "__main__":
    asyncio.run(find_and_monitor_device())
`;
  }

  /** Telemetry for a device type that has one, else null. */
  createTelemetry(deviceConfig) {
    const Telemetry = TELEMETRY_MAP[deviceConfig?.type];
    return Telemetry ? new Telemetry(deviceConfig, { logEvent: this.logEvent, now: this.now }) : null;
  }

  /** One parsed monitor line: telemetry sees status lines first, then the usual handling. */
  routeMonitorMessage(deviceAddress, message, decoder) {
    const telemetry = this.telemetry.get(deviceAddress);
    if (telemetry && message.status) telemetry.onStatus(message);
    this.handleMessage(deviceAddress, message, decoder);
  }

  /** A fenced monitor's heart rate goes to the active take; nothing else about it is used or logged. */
  _projectMonitorSample(registration, address, message, decoder) {
    if (message.type !== 'data' || message.error || message.status) return;
    this.projectRecordingSample?.(registration, { transport: 'ble', address, measuredAt: observationTime(message) }, () =>
      decoder instanceof BleHeartRateDecoder ? recordingHeartRate(message) : null);
  }

  handleMessage(deviceAddress, message, decoder) {
    const origin = { transport: 'ble', address: deviceAddress, measuredAt: observationTime(message) };
    if (!this._isHome(deviceAddress, message.type === 'data' && { measuredAt: origin.measuredAt })) return;
    if (message.status && typeof decoder?.onStatus === 'function') {
      const statusEvent = decoder.onStatus(message);
      const wsStatus = statusEvent && decoder.formatStatusForWebSocket(this.devices.get(deviceAddress), statusEvent);
      if (wsStatus && this.broadcastCallback) this.broadcastCallback(wsStatus, origin);
    }
    // A device with telemetry has already logged its status line.
    if (message.status && this.telemetry.has(deviceAddress)) return;

    if (message.error) {
      console.error('❌ BLE Error:', message.error);
      return;
    }

    if (message.status === 'scanning') {
      console.log('🔍 Scanning for BLE device...');
      return;
    }

    if (message.status === 'waiting') {
      console.log(`⏳ ${message.message}`);
      return;
    }

    if (message.status === 'found') {
      console.log(`✅ Found BLE device: ${message.name || this.devices.get(deviceAddress)?.name}`);
      return;
    }

    if (message.status === 'connected') {
      console.log(`✅ Connected to BLE device: ${this.devices.get(deviceAddress)?.name}`);
      return;
    }

    if (message.status === 'listening') {
      console.log('👂 Listening for BLE data...');
      return;
    }

    if (message.status === 'disconnected') {
      console.log(`⚠️  ${message.message}`);
      return;
    }

    if (message.status === 'error' && message.retry) {
      console.log(`⚠️  BLE error: ${message.message} - retrying...`);
      return;
    }

    if (message.type === 'data') {
      this.handleDeviceData(deviceAddress, message.data, decoder, {
        monoMs: message.mono_ms, wallMs: message.wall_ms,
      }, origin);
    }
  }

  handleDeviceData(deviceAddress, dataArray, decoder, meta = {}, origin = { transport: 'ble', address: deviceAddress, measuredAt: NaN }) {
    const result = decoder.processPacket(dataArray, meta);

    if (!result) return;

    const deviceConfig = this.devices.get(deviceAddress);
    if (typeof decoder.describe === 'function') {
      const telemetry = this.telemetry.get(deviceAddress);
      if (telemetry) telemetry.onResult(result);
      else console.log(decoder.describe(result));
      const wsData = decoder.formatForWebSocket(deviceConfig);
      if (wsData && this.broadcastCallback) this.broadcastCallback(wsData, origin);
      return;
    }

    const now = Date.now();
    const lastLog = this._lastJumpLogTime || 0;
    if (now - lastLog > 1000) {
      this._lastJumpLogTime = now;
      const timestamp = new Date().toISOString().split('T')[1].slice(0, -5);
      console.log(`[${timestamp}] Jumprope: ${result.revolutions} revolutions`);
    }

    const wsData = decoder.formatForWebSocket(deviceConfig);
    if (this.broadcastCallback) {
      this.broadcastCallback(wsData, origin);
    }
  }

  async stopMonitoring(deviceAddress) {
    const process = this.activeMonitors.get(deviceAddress);
    const state = this.monitorState.get(deviceAddress);
    if (process || state) {
      this._markDeliberate(deviceAddress);
      clearTimeout(state?.restartTimer);
      this.telemetry.get(deviceAddress)?.stop();
      this.telemetry.delete(deviceAddress);
      process?.kill();
      this.activeMonitors.delete(deviceAddress);
      this.monitorState.delete(deviceAddress);
      this._stopWatchdogIfIdle();
      this.decoders.delete(deviceAddress);
      if (this._isHome(deviceAddress)) console.log(`🛑 Stopped monitoring device: ${deviceAddress}`);
      return true;
    }
    return false;
  }

  /**
   * Entries are { user, address } (address pins the device) or a bare user id
   * string (no address: that user pairs with nothing until an address is set).
   */
  configureBleUsers(users) {
    this.bleUsers = [];
    this.bleAddressUsers = new Map();
    this.unknownHRLogged = new Set();
    for (const entry of users || []) {
      const user = typeof entry === 'string' ? entry : entry?.user;
      if (!user) continue;
      this.bleUsers.push(user);
      const address = typeof entry === 'object' ? normalizeBleAddress(entry.address) : null;
      if (address) {
        const prior = this.bleAddressUsers.get(address);
        if (prior && prior !== user && !this.recordingActive()) console.log(`⚠️  BLE HR address ${address} is configured for both ${prior} and ${user} - ${user} wins`);
        this.bleAddressUsers.set(address, user);
      } else if (!this.recordingActive()) console.log(`⚠️  BLE HR user ${user} has no address in config - it will not pair`);
    }
    if (this.bleUsers.length > 0 && this.bleAddressUsers.size === 0) {
      console.log('⚠️  No ble_users entry has an address - the BLE HR scan can never pair; add { user, address } entries');
    }
    console.log(`📋 BLE HR users configured: ${this._describeBleUsers()}`);
  }

  _describeBleUsers() {
    return this.recordingActive() ? this.bleUsers.length : this.bleUsers.join(', ') || 'none';
  }

  async startHRScan() {
    if (this.hrScanProcess) {
      console.log('⚠️  BLE HR scan already running');
      return true;
    }

    if (this.bleUsers.length === 0) {
      console.log('⚠️  No BLE HR users configured');
      return false;
    }

    console.log(`🔍 Starting BLE HR scan for users: ${this._describeBleUsers()}`);

    const pythonScript = this._generateHRScanScript();

    this.hrScanProcess = this.spawnProcess('python3', ['-c', pythonScript], {
      stdio: ['pipe', 'pipe', 'pipe']
    });

    const connections = new Map();
    const release = this.registerReceiver?.({
      transport: 'ble', key: 'ble:hr-scan', connection: (key) => connections.get(key),
      discardRecordingState: (keys) => {
        for (const [address, userId] of this.hrMatched) {
          if (keys.includes(`ble:${address.toLowerCase()}`)) this.hrDecoders.delete(userId);
        }
      },
    });
    const updateConnection = (key, current) => {
      if (current === (connections.get(key) ?? null)) return;
      if (current === null) connections.delete(key);
      else connections.set(key, current);
      release?.changed(key);
    };
    const invalidateConnections = () => { for (const key of [...connections.keys()]) updateConnection(key, null); };

    // A recording collector also proves which connection each line came from.
    if (release) readHelperMessages(this.hrScanProcess.stdout, (message) => {
      if (typeof message.address === 'string' && message.address) {
        const key = `ble:${message.address.toLowerCase()}`;
        updateConnection(key, trackConnection(connections.get(key) ?? null, message));
      } else if (!['scanning', 'waiting'].includes(message.status)) invalidateConnections();
      this._handleHRMessage(message, release);
    }, invalidateConnections);
    else this.hrScanProcess.stdout.on('data', (data) => {
      const lines = data.toString().split('\n').filter(l => l.trim());
      for (const line of lines) {
        try {
          const msg = JSON.parse(line);
          this._handleHRMessage(msg);
        } catch (e) {
          // ignore non-JSON
        }
      }
    });

    this.hrScanProcess.stderr.on('data', (data) => {
      const output = data.toString();
      // The scan helper's stderr does not say which device it is about.
      if (!this.recordingActive() && !output.includes('DeprecationWarning')) {
        console.error('❌ BLE HR scan error:', output.trim());
      }
    });

    this.hrScanProcess.on('close', (code) => {
      release?.();
      console.log(`🛑 BLE HR scan stopped (code: ${code})`);
      this.hrScanProcess = null;
      this.hrDecoders.clear();
      this.hrMatched.clear();
    });

    return true;
  }

  async stopHRScan() {
    if (this.hrScanProcess) {
      this.hrScanProcess.kill();
      this.hrScanProcess = null;
      this.hrDecoders.clear();
      this.hrMatched.clear();
      console.log('🛑 BLE HR scan stopped');
      return true;
    }
    return false;
  }

  _handleHRMessage(msg, registration) {
    const origin = { transport: 'ble', address: msg.address, measuredAt: observationTime(msg) };
    if (!msg.address) {
      if (this.recordingActive()) {
        if (msg.status === 'scanning') console.log('🔍 Scanning for BLE HR devices...');
        else if (msg.status === 'error') console.log('❌ BLE HR scan error');
        return;
      }
    } else if (!this._isHome(msg.address, msg.type === 'hr_data' && { measuredAt: origin.measuredAt })) {
      if (msg.type === 'hr_data' && !msg.status) this.projectRecordingSample?.(registration, origin, () => recordingHeartRate(msg));
      return;
    }
    if (msg.status) {
      if (msg.status === 'found') {
        console.log(`✅ Found BLE HR device: ${msg.name || msg.address}`);
        this._matchHRDevice(msg.address, msg.name);
      } else if (msg.status === 'connected') {
        console.log(`✅ Connected to BLE HR: ${msg.address}`);
      } else if (msg.status === 'disconnected') {
        const userId = this.hrMatched.get(msg.address);
        if (userId) {
          console.log(`⚠️  BLE HR disconnected: ${userId} (${msg.address})`);
          this.hrMatched.delete(msg.address);
          this.hrDecoders.delete(userId);
        }
      } else if (msg.status === 'scanning') {
        console.log('🔍 Scanning for BLE HR devices...');
      } else if (msg.status === 'connecting') {
        console.log(`🔗 Connecting to BLE HR: ${msg.address}`);
      } else if (msg.status === 'listening') {
        console.log(`👂 Listening for BLE HR data: ${msg.address}`);
      } else if (msg.status === 'error') {
        console.log(`❌ BLE HR error (${msg.address || 'scan'}): ${msg.message}`);
      }
      return;
    }

    if (msg.type === 'hr_data') {
      // A strap found while a take held it was never paired; pair it once it is back home.
      if (registration && !this.hrMatched.has(msg.address)) this._matchHRDevice(msg.address, msg.name);
      const userId = this.hrMatched.get(msg.address);
      if (!userId) return;

      let decoder = this.hrDecoders.get(userId);
      if (!decoder) {
        decoder = new BleHeartRateDecoder();
        this.hrDecoders.set(userId, decoder);
      }

      const result = decoder.processPacket(msg.data);
      if (!result) return;

      // Throttle logging to once per second per user
      const now = Date.now();
      const logKey = `ble_hr_${userId}`;
      const lastLog = this._lastLogTime?.get(logKey) || 0;
      if (now - lastLog > 1000) {
        if (!this._lastLogTime) this._lastLogTime = new Map();
        this._lastLogTime.set(logKey, now);
        console.log(`BLE HR (${userId}): ${result.hr} bpm`);
      }

      const wsData = decoder.formatForWebSocket(userId);
      if (this.broadcastCallback) {
        this.broadcastCallback(wsData, origin);
      }
    }
  }

  _matchHRDevice(address, name) {
    if (this.hrMatched.has(address)) return;

    const key = normalizeBleAddress(address);
    const userId = key ? this.bleAddressUsers.get(key) : null;
    if (!userId) {
      if (key && !this.unknownHRLogged.has(key)) {
        this.unknownHRLogged.add(key);
        console.log(`ℹ️  Ignoring unconfigured BLE HR device ${name || '(unnamed)'} [${address}] - add its address to ble_users to pair it`);
      }
      return;
    }
    this.hrMatched.set(address, userId);
    console.log(`✅ Matched BLE HR device ${name || address} → ${userId} (configured address)`);
  }

  _generateHRScanScript() {
    return `
import asyncio
import subprocess
import sys
import json
from datetime import datetime${this.allowsHome ? ', timezone' : ''}

try:
    from bleak import BleakClient, BleakScanner
except ImportError:
    print(json.dumps({"error": "bleak not installed"}))
    sys.exit(1)

HR_SERVICE_UUID = "0000180d-0000-1000-8000-00805f9b34fb"
HR_MEASUREMENT_UUID = "00002a37-0000-1000-8000-00805f9b34fb"

known_devices = {}  # address -> device name

def clear_bluez_cache(address):
    """Remove device from BlueZ cache to prevent stale GATT service data."""
    try:
        subprocess.run(["bluetoothctl", "remove", address],
                       capture_output=True, timeout=5)
    except Exception:
        pass

async def monitor_device(address, name):
    """Connect to a HR device and stream data. Retries on disconnect."""
    while True:
        try:
            # Clear stale cache before connecting
            clear_bluez_cache(address)
            await asyncio.sleep(1)

            print(json.dumps({"status": "connecting", "address": address}), flush=True)
            device = None
            devices = await BleakScanner.discover(timeout=10.0, service_uuids=[HR_SERVICE_UUID])
            for d in devices:
                if d.address.upper() == address.upper():
                    device = d
                    break

            if not device:
                # Address may have rotated (iPhone BLE address rotation)
                print(json.dumps({"status": "scanning_for_device", "address": address}), flush=True)
                for d in devices:
                    if d.address not in known_devices:
                        known_devices[d.address] = d.name
                        print(json.dumps({
                            "status": "found",
                            "address": d.address,
                            "name": d.name
                        }), flush=True)
                        asyncio.create_task(monitor_device(d.address, d.name))
                return

            async with BleakClient(device, timeout=20.0) as client:
                print(json.dumps({"status": "connected", "address": address}), flush=True)

                def on_hr_data(sender, data):
                    output = {
                        "type": "hr_data",
                        "address": address,
                        "timestamp": datetime.now(${this.allowsHome ? 'timezone.utc' : ''}).isoformat(),
                        "data": list(data)
                    }
                    print(json.dumps(output), flush=True)

                await client.start_notify(HR_MEASUREMENT_UUID, on_hr_data)
                print(json.dumps({"status": "listening", "address": address}), flush=True)

                while client.is_connected:
                    await asyncio.sleep(1)

                print(json.dumps({"status": "disconnected", "address": address, "message": "Connection lost, reconnecting..."}), flush=True)

        except Exception as e:
            print(json.dumps({"status": "error", "address": address, "message": str(e)}), flush=True)

        await asyncio.sleep(5)

async def scan_and_connect():
    print(json.dumps({"status": "scanning"}), flush=True)

    while True:
        devices = await BleakScanner.discover(timeout=10.0, service_uuids=[HR_SERVICE_UUID])

        for device in devices:
            if device.address not in known_devices:
                known_devices[device.address] = device.name
                print(json.dumps({
                    "status": "found",
                    "address": device.address,
                    "name": device.name
                }), flush=True)
                asyncio.create_task(monitor_device(device.address, device.name))

        if not known_devices:
            print(json.dumps({"status": "waiting", "message": "No HR devices found, retrying..."}), flush=True)

        await asyncio.sleep(30)

if __name__ == "__main__":
    asyncio.run(scan_and_connect())
`;
  }

  async cleanup() {
    console.log('🧹 Cleaning up BLE monitors...');
    if (this.hrScanProcess) {
      this.hrScanProcess.kill();
      this.hrScanProcess = null;
    }
    this.hrDecoders.clear();
    this.hrMatched.clear();
    for (const [address, process] of this.activeMonitors) {
      this._markDeliberate(address);
      process.kill();
    }
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.watchdogTimer = null;
    for (const telemetry of this.telemetry.values()) telemetry.stop('cleanup');
    this.telemetry.clear();
    this.activeMonitors.clear();
    for (const state of this.monitorState.values()) clearTimeout(state.restartTimer);
    this.monitorState.clear();
    this.decoders.clear();
    this.devices.clear();
  }

  getStatus() {
    return {
      initialized: this.initialized,
      devices_monitoring: this.activeMonitors.size,
      devices: Array.from(this.devices.values()).map(d => ({
        name: d.name,
        type: d.type,
        address: d.address
      })),
      hr_scan: {
        running: !!this.hrScanProcess,
        configured_users: this.bleUsers,
        matched: Object.fromEntries(this.hrMatched)
      }
    };
  }
}
