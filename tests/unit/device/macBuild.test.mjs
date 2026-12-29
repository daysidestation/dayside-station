import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { parse } from 'yaml'

// A stand-in for gh: each attempt of the Mac run ends as listed, "<conclusion> <steps that ran>".
function report(ctx, ...attempts) {
  const dir = mkdtempSync(join(tmpdir(), 'mac-build-'))
  ctx.onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'attempts'), attempts.join('\n') + '\n')
  writeFileSync(join(dir, 'asked'), '1')
  writeFileSync(join(dir, 'gh'), `#!/bin/bash
echo "$*" >> ${dir}/calls
case "$*" in
  "workflow run"*) ;;
  "run list"*) echo 42 ;;
  "run rerun"*) echo $(( $(cat ${dir}/asked) + 1 )) > ${dir}/asked; touch ${dir}/running ;;
  *"--json status "*) if [ -e ${dir}/running ]; then rm ${dir}/running; echo queued; else echo completed; fi ;;
  *) sed -n "$(cat ${dir}/asked)p" ${dir}/attempts ;;
esac
`, { mode: 0o700 })
  const { status, stdout } = spawnSync('bash', ['tools/device/mac-build.sh'], { encoding: 'utf8', env: {
    PATH: dir + ':' + process.env.PATH, MAC_TARGETS: 'food links', MAC_POLL_S: '0', GITHUB_RUN_ID: '7', GITHUB_RUN_ATTEMPT: '1',
    GITHUB_REF_NAME: 'main', GITHUB_SHA: 'abc', GITHUB_SERVER_URL: 'https://example.org', GITHUB_REPOSITORY: 'a/b',
  } })
  return { status, stdout, calls: readFileSync(join(dir, 'calls'), 'utf8') }
}

it('passes when the Mac samples build', ctx => {
  const { status, calls } = report(ctx, 'success 9')
  expect(status).toBe(0)
  expect(calls).toContain('workflow run mac-builds.yml --ref main -f sha=abc -f key=7-1 -f targets=food links')
  expect(calls).not.toContain('rerun')
})

it('fails when a Mac took the job and the build failed', ctx => {
  const { status, stdout, calls } = report(ctx, 'failure 6')
  expect(status).toBe(1)
  expect(stdout).toContain('::error::')
  expect(calls).not.toContain('rerun')
})

it('asks again when no Mac was free, and still reports a failed build', ctx => {
  expect(report(ctx, 'failure 0', 'success 9').status).toBe(0)
  expect(report(ctx, 'cancelled 0', 'failure 6').status).toBe(1)
})

it('ends with a warning when no Mac turns up at all', ctx => {
  const { status, stdout, calls } = report(ctx, 'failure 0', 'failure 0', 'failure 0')
  expect(status).toBe(0)
  expect(stdout).toContain('::warning::')
  expect(calls.match(/rerun/g)).toHaveLength(2)
})

it('keeps every Mac job in the workflow that nobody is mailed about', () => {
  const read = name => parse(readFileSync('.github/workflows/' + name, 'utf8'))
  const main = read('device-builds.yml'), mac = read('mac-builds.yml')
  expect(Object.values(main.jobs).map(job => job['runs-on'])).not.toContain('macos-15')
  expect(main.jobs.mac.permissions).toEqual({ contents: 'read', actions: 'write' })
  expect(Object.keys(mac.on)).toEqual(['workflow_dispatch'])
  expect(mac.permissions).toEqual({ contents: 'read' })
})
