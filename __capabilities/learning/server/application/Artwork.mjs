import { LessonError } from './ports/LessonPorts.mjs';

export function createArtworkService({ normalize, store, load }) {
  return {
    async upload(data) {
      if (
        typeof data !== 'string' ||
        data.length > 8_000_000 ||
        !data.startsWith('data:image/jpeg;base64,')
      ) {
        throw new LessonError('Choose a JPEG up to 6 MB');
      }
      const bytes = await normalize(data.slice(23));
      if (!bytes) throw new LessonError('Cannot read this image');
      return store(bytes);
    },
    read: (id) => (/^[a-f0-9]{40}$/.test(id) ? load(id) : null),
  };
}
