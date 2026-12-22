const MAX_MANIFEST_BYTES = 128 * 1024;
const MAX_TEXT_BYTES = 64 * 1024;
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/gif']);
const imageRoles = new Set(['cover', 'page']);

const hasText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;

async function readText(resource, limit) {
  if (!resource || resource.size < 1 || resource.size > limit) return null;
  const chunks = [];
  for await (const chunk of resource.open()) chunks.push(chunk);
  resource.assertAvailable();
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    return text.trim() ? text : null;
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
}

/** Parse one edition using resources that the store has verified against the signed catalog. */
export async function readBookEdition(item, resources) {
  if (item.readerVersion !== '1' || item.kind !== 'book') return null;
  const manifests = item.assets.filter(asset => asset.role === 'manifest');
  const manifest = manifests[0];
  if (manifests.length !== 1 || manifest.mime !== 'application/json') return null;

  const manifestText = await readText(resources.get(manifest.id), MAX_MANIFEST_BYTES);
  let document;
  try { document = JSON.parse(manifestText); }
  catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  const { title, pages } = document ?? {};
  if (!hasText(title, 512) || (item.metadata?.title && item.metadata.title !== title)
    || !Array.isArray(pages) || pages.length === 0 || pages.length !== item.metadata?.totalPages) return null;

  const assets = new Map(item.assets.map(asset => [asset.id, asset]));
  const imageIds = new Set(item.assets.filter(asset => imageRoles.has(asset.role)).map(asset => asset.id));
  if (imageIds.size !== pages.length || manifest.children.length !== pages.length
    || manifest.children.some(id => !imageIds.has(id))) return null;

  const ordered = [];
  for (const [offset, page] of pages.entries()) {
    if (page?.index !== offset + 1 || !hasText(page.label, 256) || !imageIds.delete(page.imageId)) return null;
    const image = assets.get(page.imageId);
    if (!imageTypes.has(image.mime) || (page.role !== undefined && page.role !== image.role)) return null;

    const description = assets.get(page.descriptionId);
    const transcript = assets.get(page.transcriptionId);
    if (description?.role !== 'description' || description.mime !== 'text/plain'
      || !image.children.includes(description.id)) return null;
    if (page.transcriptionId != null && (transcript?.role !== 'transcription'
      || transcript.mime !== 'text/plain' || !image.children.includes(transcript.id))) return null;
    if (image.children.some(id => (assets.get(id)?.role === 'description' && id !== description.id)
      || (assets.get(id)?.role === 'transcription' && id !== transcript?.id))) return null;

    ordered.push({ page, image, description, transcript });
  }

  const entries = [];
  for (const { page, image, description, transcript } of ordered) {
    const alternative = await readText(resources.get(description.id), MAX_TEXT_BYTES);
    const transcription = transcript && await readText(resources.get(transcript.id), MAX_TEXT_BYTES);
    if (!alternative || (transcript && !transcription)) return null;
    entries.push({
      index: page.index, image, label: page.label, description: alternative,
      ...(transcription && { transcript: transcription }),
    });
  }
  return { title, totalPages: entries.length, pages: entries };
}

export async function validateBookPack(pack, resources) {
  for (const item of pack.items) {
    if (item.reader === 'books' && !await readBookEdition(item, resources)) {
      throw Object.assign(new Error('The book page manifest is invalid'), { code: 'invalid_book_manifest' });
    }
  }
}
