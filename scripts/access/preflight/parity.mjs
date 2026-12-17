// Compare observable decisions over the same concurrent session requests.
// Response shapes differ across the two APIs. Never export a session record.
export async function sessionWorkload(get, cookie) {
  const calls = Array.from({ length: 8 }, () => [cookie, null, 'dayside_session=invalid']).flat();
  const rows = await Promise.all(calls.map(async credential => {
    const { status, value } = await get(credential);
    const sessions = value?.sessions;
    return { status, count: Array.isArray(sessions) ? sessions.length : 0,
      current: sessions?.filter?.(row => row.current)?.length ?? 0 };
  }));
  const passed = rows.every(({ status, count, current }, i) => i % 3 === 0
    ? status === 200 && count === 1 && current === 1
    : status === 401 && count === 0 && current === 0);
  return { passed, requests: rows.length, allowed: rows.filter(row => row.status === 200).length };
}
