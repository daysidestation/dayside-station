#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const firmware = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const owner = path.resolve(firmware, '../../../../../__app_modules/learning/school/esp32/ticalc');
const output = path.join(tmpdir(), 'schoolcalc-wire-native-test');
const compile = spawnSync(process.env.CXX || 'c++', [
  '-std=c++17', '-Wall', '-Wextra', '-Werror',
  '-I', path.join(firmware, 'src'), '-I', owner,
  path.join(firmware, 'src', 'SchoolCalcBase64.cpp'),
  path.join(firmware, 'src', 'TiLinkWire.cpp'),
  path.join(owner, 'SchoolCalcWire.cpp'),
  path.join(owner, 'SchoolCalcForegroundWire.cpp'),
  path.join(owner, 'SchoolCalcForegroundSession.cpp'),
  path.join(owner, 'SchoolCalcInput.cpp'),
  path.join(owner, 'SchoolCalcDiagnostics.cpp'),
  path.join(owner, 'SchoolCalcTransportAwareness.cpp'),
  path.join(owner, 'SchoolCalcRelaySession.cpp'),
  path.join(owner, 'test', 'native', 'test_schoolcalc_wire.cpp'),
  path.join(owner, 'test', 'native', 'test_schoolcalc_foreground_wire.cpp'),
  path.join(owner, 'test', 'native', 'test_schoolcalc_foreground_session.cpp'),
  path.join(owner, 'test', 'native', 'test_schoolcalc_input.cpp'),
  path.join(owner, 'test', 'native', 'test_schoolcalc_diagnostics.cpp'),
  path.join(owner, 'test', 'native', 'test_schoolcalc_transport_awareness.cpp'),
  path.join(owner, 'test', 'native', 'test_schoolcalc_relay_session.cpp'),
  '-o', output,
], { stdio: 'inherit' });
if (compile.status !== 0) process.exit(compile.status ?? 1);
const test = spawnSync(output, [], { stdio: 'inherit' });
if (test.status !== 0) process.exit(test.status ?? 1);
const configTest = spawnSync('npm', [
  'run', 'test:file', '--', path.join(firmware, 'tools', 'gen-config.test.mjs'),
], { cwd: firmware, stdio: 'inherit' });
process.exit(configTest.status ?? 1);
