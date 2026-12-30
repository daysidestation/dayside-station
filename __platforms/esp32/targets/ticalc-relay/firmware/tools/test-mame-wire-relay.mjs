#!/usr/bin/env node
/**
 * Historical diagnostic only.  Stock MAME's TI-86 port-7 implementation is
 * explicitly incomplete, so this file must never report wire-test success.
 * Use test-tilem-wire-relay.mjs for the raw-link lane and
 * ti86-mame-input-gate.mjs for MAME keyboard/UI coverage.
 */

process.stderr.write('[ticalc:mame] BLOCKED: stock MAME TI-86 port 7/raw bitsock is not implemented; '
  + 'this historical diagnostic cannot be used as a wire test. Use test-tilem-wire-relay.mjs.\n');
process.exitCode = 2;
