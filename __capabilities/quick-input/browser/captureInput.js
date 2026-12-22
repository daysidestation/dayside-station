const LIMIT = 16384;

/** `/capture#to=journal&text=…`. The fragment never reaches a server. */
export function readCapture(href, destinations) {
  const fields = new URLSearchParams(new URL(href).hash.slice(1));
  const to = fields.get('to');
  return {
    to: to && Object.hasOwn(destinations, to) ? to : null,
    text: (fields.get('text') ?? '').slice(0, LIMIT),
  };
}
