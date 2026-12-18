// Project the fields consumed by the room dashboard. Entity inventory,
// matching patterns and other internal policy sections stay server-side.
export async function projectDashboardConfig(config, access) {
  if (!access) return config;
  const { canRead, canToggle } = access;
  const summary = { scenes: [], weather: config.summary?.weather === true };
  const temp = config.summary?.temp_chart;
  const series = [];
  for (const entry of temp?.series ?? []) {
    if (await canRead(entry.entity)) series.push({ entity: entry.entity, label: entry.label, color: entry.color });
  }
  if (series.length) summary.temp_chart = { series, hours: temp.hours, title: series.length === temp.series.length ? temp.title : null };
  const energy = config.summary?.energy_chart;
  if (energy && await canRead(energy.entity)) {
    summary.energy_chart = { entity: energy.entity, hours: energy.hours, title: energy.title, color: energy.color };
  }
  const rooms = [];
  for (const source of config.rooms ?? []) {
    const lights = [];
    for (const light of source.lights ?? []) {
      if (await canRead(light.entity)) lights.push({ entity: light.entity, label: light.label, controllable: await canToggle(light.entity) });
    }
    const climate = {};
    for (const key of ['temp', 'humidity']) {
      const id = source.climate?.[key];
      if (id && await canRead(id)) climate[key] = id;
    }
    const room = { id: source.id, label: source.label, icon: source.icon, lights, climate };
    for (const key of ['motion', 'media']) {
      if (source[key] && await canRead(source[key])) room[key] = source[key];
    }
    if (lights.length || Object.keys(climate).length || room.motion || room.media) rooms.push(room);
  }
  return { summary, rooms };
}
