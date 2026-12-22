import { expect, it } from 'vitest'
import { readFileSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tree, write } from '../../_fixtures/device/profiles/tree.mjs'
import { importHostModule } from '#system/modules/importHostModule.mjs'
import { deviceReport } from '../../../tools/device/boundaries.mjs'

it('loads host modules but rejects direct, encoded and symlinked device targets', async () => {
  const root = tree()
  try {
    const url = name => pathToFileURL(write(root, name, 'export default 42')).href
    expect((await importHostModule(url('jobs/job.mjs'))).default).toBe(42)
    for (const name of ['_extensions' + '/app/main.mjs','__platforms/android/task.mjs',
      '__capabilities/foo/macos/task.mjs','__app_modules/a/b/services/x/job.mjs']) {
      const ref = url(name)
      await expect(importHostModule(ref.replace('_','%5F')+'?x')).rejects.toThrow(/device/)
      const link = join(root, name.replaceAll('/','-'))
      symlinkSync(join(root,name),link)
      await expect(importHostModule(pathToFileURL(link).href)).rejects.toThrow(/device/)
    }
    await expect(importHostModule('data:text/javascript,export default 1')).rejects.toThrow()
  } finally {
    rmSync(root,{recursive:true,force:true})
  }
})

it('only trusts the audited guard implementation', () => {
  const file = '__backend/src/0_system/modules/importHostModule.mjs'
  const code = readFileSync(file,'utf8')
  const scope = source => deviceReport(new Map([[file,source]])).find(e=>e.spec===null).scope
  expect(scope(code)).toBe('host')
  expect(scope(code.replace('throw new Error','void new Error'))).toBe('dependency')
})
