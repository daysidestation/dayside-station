import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'

const script = new URL('../../../tools/docker/copy-certificate.sh', import.meta.url).pathname

it('gives one user a private copy, follows a renewal, and keeps the last good copy when one fails', () => {
  const root = mkdtempSync(join(tmpdir(), 'certificate-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const from = join(root, 'live'), to = join(root, 'run/tls')
  mkdirSync(from)
  mkdirSync(join(root, 'archive'))
  const copy = () => execFileSync('sh', ['-c', '. "$1"; copy_certificate "$2" "$3" "$4"', 'sh', script, from, to, userInfo().username], { stdio: 'pipe' })
  const renew = n => {
    for (const name of ['fullchain', 'privkey']) {
      writeFileSync(join(root, 'archive', name + n), name + n)
      rmSync(join(from, name + '.pem'), { force: true })
      symlinkSync('../archive/' + name + n, join(from, name + '.pem'))
    }
  }
  const held = () => ['fullchain.pem', 'privkey.pem'].map(name => readFileSync(join(to, name), 'utf8'))
  renew(1)
  copy()
  expect(held()).toEqual(['fullchain1', 'privkey1'])
  expect(statSync(join(to, 'privkey.pem')).mode & 0o777).toBe(0o400)
  expect(statSync(to).mode & 0o777).toBe(0o700)
  renew(2)
  copy()
  expect(held()).toEqual(['fullchain2', 'privkey2'])
  rmSync(join(from, 'privkey.pem'))
  expect(copy).toThrow()
  expect(held()).toEqual(['fullchain2', 'privkey2'])
  expect(existsSync(script)).toBe(true)
})
