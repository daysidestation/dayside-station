export function stationOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return url.origin;
  } catch { return null; }
}

export function shareAddress(origin, { url, text }) {
  const station = stationOrigin(origin);
  if (!station) return null;
  const value = text || url;
  if (!value?.trim() || value.length > 16384) return null;
  if (!text && !/^https?:\/\//i.test(url)) return null;
  const fields = new URLSearchParams(text ? { text } : { url });
  return station + '/share#' + fields;
}
