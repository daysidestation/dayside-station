import { LessonError } from './ports/LessonPorts.mjs';

export function createImportCards({
  wave,
  voiceFiles,
  capture,
  render,
  privateImages,
  artwork,
  newId,
}) {
  async function read(scan) {
    const bytes =
      typeof scan === 'string' && /^[a-f0-9]{40}$/.test(scan) && (await privateImages.load(scan));
    if (!bytes) throw new LessonError('Missing scan. Retake the photo.');
    return bytes;
  }
  return {
    async voice({ pcm }) {
      const bytes = typeof pcm === 'string' && pcm.length <= 7680000 && wave(pcm);
      if (!bytes) throw new LessonError('Choose a recording under two minutes');
      return '/api/v1/learning/images/voice/' + (await voiceFiles.store(bytes));
    },
    readVoice: (id) => (/^[a-f0-9]{40}$/.test(id) ? voiceFiles.load(id) : null),
    async print({ count = 2, ...options }) {
      if (!Number.isInteger(count) || count < 1 || count > 48)
        throw new LessonError('Print 1 to 48 cards');
      const pdf = await render({ ...options, count });
      if (!pdf) throw new LessonError('Choose a valid layout');
      return pdf.toString('base64');
    },
    async scan({ data, expected = 1, ocr = false }) {
      if (![1, 2].includes(expected) || typeof ocr !== 'boolean')
        throw new LessonError('Choose one or two cards and transcription preference');
      if (
        typeof data !== 'string' ||
        data.length > 8000000 ||
        !data.startsWith('data:image/jpeg;base64,/9j/')
      )
        throw new LessonError('Choose a JPEG up to 6 MB');
      const cards = await capture.detect(data);
      const items = await Promise.all(
        cards.map(async ({ id, number, bytes }) => {
          const scan = await privateImages.store(bytes);
          const text = ocr ? await capture.transcribe(bytes).catch(() => '') : '';
          return { scan, id: id ?? newId(), number, text: typeof text === 'string' ? text : '' };
        }),
      );
      const warning =
        items.length < expected
          ? 'Retake missing cards with all four corners visible in even light.'
          : new Set(items.map((item) => item.id)).size !== items.length
            ? 'Duplicate card. Retake the affected slot.'
            : '';
      return { items, warning };
    },
    async view({ scan }) {
      return capture.jpeg(await read(scan));
    },
    async crop({ scan, end, confirmed }) {
      if (confirmed !== true || !Number.isInteger(end) || end < 10 || end > 100)
        throw new LessonError('Confirm the visible crop contains no answer or private notes');
      return (
        '/api/v1/learning/images/' +
        (await artwork.upload(await capture.crop(await read(scan), end)))
      );
    },
  };
}
