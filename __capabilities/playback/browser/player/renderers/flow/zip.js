// The files inside a zip, unpacked by the browser itself. Enough for an EPUB, which is a plain zip of web pages.
const END = 0x06054b50;
const ENTRY = 0x02014b50;

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * @param {ArrayBuffer} buffer
 * @returns {{ has(name): boolean, bytes(name): Promise<Uint8Array>, text(name): Promise<string> }}
 */
export function openZip(buffer) {
  const view = new DataView(buffer);
  let end = view.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== END) end -= 1;
  if (end < 0) throw new Error('Not a zip file');
  const files = new Map();
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left -= 1) {
    if (view.getUint32(at, true) !== ENTRY) throw new Error('Damaged zip file');
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(new Uint8Array(buffer, at + 46, nameLength));
    files.set(name, { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), header: view.getUint32(at + 42, true) });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  const bytes = async (name) => {
    const file = files.get(name);
    if (!file) throw new Error(`Missing file: ${name}`);
    const start = file.header + 30 + view.getUint16(file.header + 26, true) + view.getUint16(file.header + 28, true);
    const packed = new Uint8Array(buffer, start, file.size);
    if (file.method === 0) return packed;
    if (file.method === 8) return inflate(packed);
    throw new Error('Unknown compression');
  };
  return { has: (name) => files.has(name), bytes, text: async (name) => new TextDecoder().decode(await bytes(name)) };
}
