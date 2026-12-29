// How a large file is read: whole when it is small enough, else in parts, a few at a time. The server that keeps the
// books takes a quarter of a second over each request, however small, and answers them one by one.
export const WHOLE_BYTES = 40 * 1024 * 1024;
export const PART_BYTES = 512 * 1024;
/** A file that needs more parts than this only to open is quicker had whole, up to the size below. */
export const PARTS_TO_OPEN = 24;
export const WHOLE_AT_MOST = 400 * 1024 * 1024;
const AT_ONCE = 4;

async function get(url, signal, range) {
  const response = await fetch(url, { signal, ...(range && { headers: { Range: `bytes=${range[0]}-${range[1] - 1}` } }) });
  if (!response.ok) throw Object.assign(new Error(`File answered ${response.status}`), { status: response.status });
  return response;
}

/** Reads parts of a file, no more than a few at once. */
export function createPartReader(url, signal) {
  const waiting = [];
  let running = 0;
  const next = () => {
    while (running < AT_ONCE && waiting.length) {
      const { begin, end, resolve, reject } = waiting.shift();
      running += 1;
      const read = () => get(url, signal, [begin, end]).then((response) => response.arrayBuffer());
      read().catch((error) => { if (signal?.aborted) throw error; return read(); })
        .then((buffer) => resolve(new Uint8Array(buffer)), reject)
        .finally(() => { running -= 1; next(); });
    }
  };
  return (begin, end) => new Promise((resolve, reject) => { waiting.push({ begin, end, resolve, reject }); next(); });
}

export const wholeFile = async (url, signal) => new Uint8Array(await (await get(url, signal)).arrayBuffer());

/** @returns {Promise<{ data: Uint8Array } | { length: number, start: Uint8Array }>} the whole file, or its size and first part */
export async function openFile(url, signal) {
  const response = await get(url, signal, [0, PART_BYTES]);
  const first = new Uint8Array(await response.arrayBuffer());
  const length = Number(response.headers.get('content-range')?.split('/')[1]);
  if (response.status !== 206 || !(length > first.length)) return { data: first };
  if (length > WHOLE_BYTES) return { length, start: first };
  return { data: await wholeFile(url, signal) };
}
