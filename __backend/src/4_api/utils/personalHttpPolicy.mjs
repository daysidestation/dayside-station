// The mounted selector and the session guard must agree, including when
// opening a private review carries its ID in a POST body to keep it out of URLs.
export function personalHttpPolicy(domain, method, path) {
  const review = domain === 'life' && /^\/life\/reviews(?:\/|$)/i.test(path);
  const read = method === 'GET' || method === 'HEAD'
    || (review && method === 'POST' && /^\/life\/reviews\/load\/?$/i.test(path));
  const id = review ? (read ? 'life.reviews.read' : 'life.reviews.write')
    : domain + (read ? '.history' : '.write');
  return { id, kind: read ? 'data' : 'command' };
}
