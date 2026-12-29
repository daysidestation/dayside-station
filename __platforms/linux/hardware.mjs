// Private target input. Only the digest belongs in the public build manifest.
function requireValid(ok) {
  if (!ok) throw new Error('Invalid Linux hardware selection')
}
function fields(obj, allowed) {
  requireValid(obj && typeof obj === 'object' && !Array.isArray(obj)
    && Object.keys(obj).every(key => allowed.split(' ').includes(key)))
  if ('label' in obj) requireValid(typeof obj.label === 'string' && /^[^<>\p{C}]{1,64}$/u.test(obj.label))
}
function claim(set, key) {
  requireValid(typeof key === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(key) && !set.has(key))
  set.add(key)
}
const count = (n, min, max) => Number.isInteger(n) && n >= min && n <= max

export function compileHardware(input, providers) {
  fields(input, 'version hubs roles')
  const { version, hubs = [], roles } = input
  requireValid(version === 1 && Array.isArray(hubs) && hubs.length <= 32 && Array.isArray(roles) && roles.length <= 32)
  const hubIds = new Set(), chains = new Set(), ids = new Set(), slots = new Set(), occupied = new Map()
  for (const hub of hubs) {
    fields(hub, 'id chain label')
    claim(hubIds, hub.id)
    requireValid(typeof hub.chain === 'string' && /^(?:[1-9]\d{0,2}-)?[1-9]\d?(?:\.[1-9]\d?){0,5}$/.test(hub.chain)
      && !chains.has(hub.chain) && hub.label)
    chains.add(hub.chain)
  }
  const compiled = roles.map(role => {
    fields(role, 'id provider kind label required minimumUsable recovery slots')
    claim(ids, role.id)
    const { id, kind, required, minimumUsable = required, recovery } = role
    const matches = providers.filter(p => p.hardwareKinds.includes(kind) && (!('provider' in role) || role.provider === p.provider))
    requireValid(matches.length === 1 && count(required, 1, 32) && count(minimumUsable, 0, required))
    const [provider] = matches
    if ('recovery' in role) {
      fields(recovery, 'actions cooldownSeconds')
      requireValid(kind === 'ant-receiver' && Array.isArray(recovery.actions) && recovery.actions.length
        && recovery.actions.every(a => ['rescan', 'attach'].includes(a))
        && new Set(recovery.actions).size === recovery.actions.length && count(recovery.cooldownSeconds, 300, 86400))
    }
    const list = role.slots === undefined ? Array.from({length: required}, (_, i) =>
      ({ id: required === 1 ? id : id + '-' + (i + 1) })) : role.slots
    requireValid(Array.isArray(list) && list.length === required)
    for (const item of list) {
      fields(item, 'id label hub port usbId serial connector')
      claim(slots, item.id)
      if ('usbId' in item) requireValid(typeof item.usbId === 'string' && /^[a-f0-9]{4}:[a-f0-9]{4}$/.test(item.usbId)
        && (kind !== 'ant-receiver' || (item.usbId.startsWith('0fcf:') && provider.usb.includes(item.usbId))))
      if ('serial' in item) requireValid(typeof item.serial === 'string' && /^[\w.-]{1,96}$/.test(item.serial))
      if ('connector' in item) requireValid(kind === 'display-output' && typeof item.connector === 'string'
        && /^[\w-]{1,40}$/.test(item.connector) && !('hub' in item || 'serial' in item || 'usbId' in item))
      if ('hub' in item || 'port' in item) requireValid(hubIds.has(item.hub) && count(item.port, 1, 127))
      // An ANT+ receiver is found by what it is. A port only says where to look first.
      if (recovery) requireValid(recovery.actions.includes('attach'))
      for (const key of [item.hub && item.hub + ':' + item.port, item.serial && 'serial:' + item.serial, item.connector]) {
        if (!key) continue
        const prior = occupied.get(key) || []
        requireValid(prior.every(p => p.kind !== kind && p.usbId && p.usbId === item.usbId))
        occupied.set(key, [...prior, { kind, usbId: item.usbId }])
      }
    }
    return { ...role, provider: provider.provider, minimumUsable, slots: list }
  })
  requireValid(slots.size <= 64)
  return { version, hubs, roles: compiled }
}
