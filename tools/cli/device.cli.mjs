#!/usr/bin/env node
import { run } from '../device/cli.mjs'

process.exitCode = await run(process.argv.slice(2))
