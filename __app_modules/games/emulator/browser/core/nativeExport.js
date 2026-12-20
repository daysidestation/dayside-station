// The protected cores are compiled binaries; the Daylight -> Dayside rename of the
// application never reached the ones already installed, which still export
// `_daylight_*`. Resolve either prefix so old and rebuilt cores both work.
const PREFIXES = ['dayside', 'daylight'];

/** The exported symbol name (no leading underscore) the core actually carries, or null. */
export function nativeExportName(module, name) {
  return PREFIXES.map(p => `${p}_${name}`).find(n => typeof module?.[`_${n}`] === 'function') ?? null;
}

/** The core's exported function for `name`, or undefined when it has neither spelling. */
export function nativeExport(module, name) {
  const found = nativeExportName(module, name);
  return found ? module[`_${found}`] : undefined;
}
