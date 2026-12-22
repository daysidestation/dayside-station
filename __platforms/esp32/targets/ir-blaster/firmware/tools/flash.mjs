#!/usr/bin/env node
// =============================================================================
// flash.mjs — regenerate config.h from ir-blasters.yml, then build + upload.
//
// Usage:
//   node tools/flash.mjs <path-to>/ir-blasters.yml [blaster-id] [--port /dev/cu.xxx]
//   node tools/flash.mjs <path-to>/ir-blasters.yml [blaster-id] --ota [--port <ip or host>]
//   DAYSIDE_IR_CONFIG=<path> node tools/flash.mjs [blaster-id] [...]
//
// USB: the port autodetects the first /dev/cu.usbserial-* if --port is omitted.
// --ota: espota to the blaster's `device.ip`, else ir-<id>.local (or --port),
// authenticated with its `device.ota.password`, which goes to PlatformIO in the
// environment (PLATFORMIO_UPLOAD_FLAGS), never onto a command line. The board
// must already run an image with OTA in it: the first one goes over USB.
// =============================================================================
import { execFileSync, spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const firmwareDir = path.join(__dirname, '..');

const argv = process.argv.slice(2);
const ota = argv.includes('--ota');
const portIdx = argv.indexOf('--port');
let port = portIdx !== -1 ? argv[portIdx + 1] : null;
const rest = argv.filter((a, i) => a !== '--port' && a !== '--ota' && (portIdx === -1 || i !== portIdx + 1));
const src = rest[0] || process.env.DAYSIDE_IR_CONFIG;
let blasterId = rest[1] || '';

if (!src) { console.error('ERROR: pass ir-blasters.yml path or set DAYSIDE_IR_CONFIG.'); process.exit(1); }

const run = (cmd, args, opts = {}) => {
  console.log(`\n$ ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { stdio: 'inherit', cwd: firmwareDir, ...opts });
};

run('node', ['tools/gen-config.mjs', src, ...(blasterId ? [blasterId] : [])]);

if (ota) {
  const { default: yaml } = await import('js-yaml');
  const cfg = yaml.load(readFileSync(src, 'utf8')) || {};
  const blasters = cfg.blasters || {};
  blasterId ||= Object.keys(blasters)[0];
  const device = blasters[blasterId]?.device || {};
  const password = String((device.ota || blasters[blasterId]?.ota || {}).password ?? '');
  if (!password) { console.error(`ERROR: blasters.${blasterId}.device.ota.password missing.`); process.exit(1); }
  port ||= device.ip || `ir-${blasterId}.local`;
  // PlatformIO runs espota with --debug, which prints its options, password included:
  // the output is piped and the password redacted before it reaches the terminal.
  // The variable is one argument, never split: the 30 s timeout lives in platformio.ini.
  console.log(`\n$ pio run -e m5-atom-ota -t upload --upload-port ${port}  (auth via env, redacted)`);
  const child = spawn('pio', ['run', '-e', 'm5-atom-ota', '-t', 'upload', '--upload-port', port], {
    cwd: firmwareDir, env: { ...process.env, PLATFORMIO_UPLOAD_FLAGS: `--auth=${password}` } });
  const redact = (chunk) => chunk.toString().split(password).join('<redacted>');
  child.stdout.on('data', (d) => process.stdout.write(redact(d)));
  child.stderr.on('data', (d) => process.stderr.write(redact(d)));
  const code = await new Promise((resolve) => child.on('close', resolve));
  if (code !== 0) { console.error(`[flash] OTA upload failed (exit ${code})`); process.exit(code || 1); }
  console.log(`\n[flash] done over the air → ${port}`);
} else {
  if (!port) {
    const dev = readdirSync('/dev').filter((f) => /^cu\.usbserial-/.test(f));
    if (!dev.length) { console.error('ERROR: no /dev/cu.usbserial-* found; pass --port.'); process.exit(1); }
    port = `/dev/${dev[0]}`;
  }
  run('pio', ['run', '-e', 'm5-atom', '-t', 'upload', '--upload-port', port]);
  console.log(`\n[flash] done → ${port}`);
}
