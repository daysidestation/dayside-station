import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { matchWebApp } from '../../../frontend/src/composition/generated/directory.mjs'

it('keeps the web launcher separate from physical stations', () => {
  const source = readFileSync('frontend/src/Apps/LauncherApp.jsx', 'utf8')
  expect(source).toContain('export default function LauncherApp(')
  expect(source).toContain('<StationLauncherProvider>')
  expect(source).toContain("useAppLauncher('Station')")
  expect(source).not.toContain('useStation(')
})

it('keeps the station identity for the web launcher at /', () => {
  expect(matchWebApp('/')).toMatchObject({
    id: 'station', home: '/', label: 'Station',
    entry: { file: '../../Apps/LauncherApp.jsx', exported: 'default' },
  })
})
