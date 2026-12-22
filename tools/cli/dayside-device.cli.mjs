#!/usr/bin/env node
// Stable command entry; implementation belongs to its application owner.
import { main } from "../../__platforms/android/cli/dayside-device.mjs";
import { runOperator } from './androidOperator.mjs';
await runOperator(main);
