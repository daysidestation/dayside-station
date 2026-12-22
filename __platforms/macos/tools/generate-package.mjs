// SwiftPM resolves only the edges selected by the shared resolver.
export function generatePackage({ modules, profiles, edges }) {
  const names = new Map(modules.map(m => [m.id, m.module]))
  const used = new Set(['stationmenu'])
  for (const name of names.values()) {
    if (!/^[A-Z][A-Za-z0-9_]*$/.test(name) || used.has(name.toLowerCase())) {
      throw new Error('Invalid or duplicate Swift target')
    }
    used.add(name.toLowerCase())
  }
  const owners = new Map(profiles.map(p => [p.id, names.get(p.module)]))
  const targets = [...names.values()].map(name => {
    const dependencies = new Set()
    for (const { from, to } of edges) {
      const other = owners.get(to)
      if (owners.get(from) === name && other && other !== name) dependencies.add(other)
    }
    return '.target(name: "' + name + '", dependencies: ' + JSON.stringify([...dependencies]) + ')'
  })
  targets.push('.executableTarget(name: "StationMenu", dependencies: ' + JSON.stringify([...names.values()]) + ')')
  return `// swift-tools-version: 5.10
import PackageDescription
let package = Package(name: "StationMenu", platforms: [.macOS(.v14)], targets: [
    ${targets.join(',\n    ')}
])
`
}

export function registration(manifest) {
  const shells = manifest.profiles.filter(p => p.constraints.shell === true)
  if (shells.length !== 1) throw new Error('Select exactly one menu shell')
  const shell = manifest.modules.find(m => m.id === shells[0].module).module
  const names = manifest.modules.map(m => m.module)
  return [...names.map(name => 'import ' + name),
    '@main enum StationEntry {', '    @MainActor static func main() {',
    ...names.map(name => '        ' + name + '.Registration.install()'),
    '        ' + shell + '.Registration.run()', '    }', '}', ''].join('\n')
}
