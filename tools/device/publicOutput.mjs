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

// Convert failed Gradle output to fixed labels only. Never return a match,
// URL, task name, argument, or raw tool message to the public workflow.
function gradleFailure({ status, error, signal, stdout, stderr }) {
  if (error) return error.code === 'ENOBUFS' ? 'output limit' : 'spawn error'
  if (signal) return 'terminated by signal'
  const output = String(stderr ?? '') + '\n' + String(stdout ?? '')
  let phase = 'unknown'
  if (/org\.gradle\.wrapper\.Download|Downloading from .* failed: timeout/.test(output)) phase = 'wrapper download'
  else if (/Gradle build daemon disappeared|unable to start the daemon process/i.test(output)) phase = 'daemon'
  else if (/Could not (?:resolve|download|GET|HEAD)|was not found in any of the following sources/i.test(output)) phase = 'dependency resolution'
  else if (/Execution failed for task/.test(output)) phase = 'task'

  let cause
  if (/(?:status code|response code:) 429\b|Too Many Requests/i.test(output)) cause = 'rate limited'
  else if (/UnknownHostException|Name or service not known/i.test(output)) cause = 'DNS'
  else if (/SocketTimeoutException|timed out|failed: timeout/i.test(output)) cause = 'timeout'
  else if (/SSLHandshakeException|PKIX path building failed/i.test(output)) cause = 'TLS'
  else if (/connection (?:reset|refused)/i.test(output)) cause = 'connection error'
  return [Number.isInteger(status) && 'exit ' + status, phase, cause].filter(Boolean).join(', ')
}

// Keep both streams private even on failure. A successful tool can leak a
// credential on stderr, which execFileSync would otherwise discard or echo.
function checked(result, failed, command, args = []) {
  const { stdout, stderr } = result
  checkOutput(stdout)
  checkOutput(stderr)
  if (failed) {
    const script = /^(?:gradlew|[\w/-]+\.mjs)$/.test(args[0]) ? ' ' + basename(args[0]) : ''
    const tool = basename(command) + script
    // Only the synchronous public Android preparation has a spawn status.
    const detail = tool === 'bash gradlew' && 'status' in result ? ', ' + gradleFailure(result) : ''
    throw Object.assign(new Error('Device tool failed'), {
      tool: tool + detail, rateLimited: detail.endsWith(', rate limited'),
    })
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
