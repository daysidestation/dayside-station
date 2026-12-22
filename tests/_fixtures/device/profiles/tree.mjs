import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

export const tree = () => mkdtempSync(join(tmpdir(), 'device-'))
export function write(root, path, content) {
  const file = join(root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
  return file
}

export const owner = '__capabilities/screen-host'
export function profile(root, id = 'terminal', module = 'ScreenHost', base = owner) {
  write(root, base + '/macos/' + module + '/Module.swift', '// fixture')
  return write(root, base + '/device-profiles/macos/' + id + '.yml',
    `schema: 1\nid: ${id}\nmodule: ${module}\n`)
}
