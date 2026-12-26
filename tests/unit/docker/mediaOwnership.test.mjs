import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'

const source = readFileSync(new URL('../../../tools/docker/entrypoint.sh', import.meta.url), 'utf8')
const section = source.slice(source.indexOf('# Fix media volume ownership'), source.indexOf("# The app's own copy"))
  .replaceAll('/usr/src/app/media', '.')

// Exercise the entrypoint's ordering without accessing Docker or real media.
function boot(accessible) {
  const cwd = mkdtempSync(join(tmpdir(), 'media-boot-'))
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }))
  return execFileSync('bash', ['-c', `
    function su-exec { return ${accessible ? 0 : 1}; }
    function curl { test -e started; }
    function sleep { command sleep 0.01; }
    function nice { [ "$1 $2 $3" = "-n 19 find" ] && echo scan; }
    ${section}
    echo start
    touch started
    wait
  `], { cwd, encoding: 'utf8', timeout: 3000 }).trim().split('\n')
}

it('starts before walking a usable media volume', () => {
  expect(boot(true)).toEqual(['start', 'scan'])
})

it('checks an inaccessible volume before starting', () => {
  expect(boot(false)).toEqual(['scan', 'start'])
})
