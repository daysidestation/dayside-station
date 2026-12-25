import { execFile, spawnSync } from 'node:child_process'
import { basename } from 'node:path'
import { promisify } from 'node:util'
import AdmZip from 'adm-zip'

const execute = promisify(execFile)
const marker = 'DAYSIDE_PROVISIONING_CANARY_'
const wide = Buffer.from(marker, 'utf16le')

export class UnsafeOutput extends Error {
  constructor(stage) {
    super('Unsafe ' + stage)
    this.stage = stage
  }
}

export function checkOutput(bytes, stage = 'tool output') {
  if (bytes?.includes(marker) || (Buffer.isBuffer(bytes) && bytes.includes(wide))) {
    throw new UnsafeOutput(stage)
  }
}

// Keep both streams private even on failure. A successful tool can leak a
// credential on stderr, which execFileSync would otherwise discard or echo.
// Only the tool's own name may be shown, never its arguments or output.
function checked({ stdout, stderr }, failed, command, args = []) {
  checkOutput(stdout)
  checkOutput(stderr)
  if (failed) {
    const script = /^(?:gradlew|[\w/-]+\.mjs)$/.test(args[0]) ? ' ' + basename(args[0]) : ''
    throw Object.assign(new Error('Device tool failed'), { tool: basename(command) + script })
  }
  return { stdout, stderr }
}

export function runToolSync(command, args, options) {
  const result = spawnSync(command, args, { ...options, stdio: 'pipe' })
  return checked(result, result.status !== 0 || result.error, command, args).stdout
}

export async function runTool(command, args, options) {
  const result = await execute(command, args, options).catch(error => checked(error, true, command, args))
  return checked(result)
}

// The menu is a plain tar. APKs and Chromium ZIPs also need decompressed
// inspection, including the Android payload JAR nested inside the APK.
export function checkArtifact(bytes, zipped = false, depth = 0) {
  checkOutput(bytes, 'artifact')
  if (!zipped) return
  if (depth > 4) throw new Error('Archive nesting limit')
  for (const entry of new AdmZip(bytes).getEntries()) {
    if (entry.isDirectory) continue
    const data = entry.getData()
    checkArtifact(data, data.length >= 4 && data.readUInt32LE(0) === 0x04034b50, depth + 1)
  }
}
