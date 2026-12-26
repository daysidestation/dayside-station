/**
 * The names the household lets a web address lead to on its own network (`share/config.yml`, `url.allowHosts`).
 * Every other private address is refused. A name only, never a number: the stream proxy refuses those always.
 */
export function allowedWebHosts(configService) {
  let named = null;
  try { named = configService?.getHouseholdAppConfig?.(null, 'share')?.url?.allowHosts; } catch { named = null; }
  return (Array.isArray(named) ? named : []).filter((host) => typeof host === 'string').map((host) => host.trim().toLowerCase()).filter(Boolean);
}
