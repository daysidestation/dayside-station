import multer from 'multer';
import { crossSiteRefusal } from '#system/http/middleware/crossSiteGuard.mjs';
import { sendInternalError } from '#api/utils/internalError.mjs';

const receive = multer({ storage: multer.memoryStorage(), limits: { fileSize: 32 * 1024 * 1024, files: 1,
  fields: 2, fieldSize: 1024 } }).single('file');
const refused = new Set(['bad-extension', 'bad-mxl', 'not-xml', 'timewise', 'not-partwise', 'no-notes',
  'slug-too-long', 'bad-folder', 'bad-filename', 'basename-exists', 'slug-collides', 'invalid-request']);

export function registerScores(router, scores) {
  const denied = res => res.status(403).json({ error: 'Access denied' });
  const handle = operation => async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      if (!req.authIdentity) return denied(res);
      await operation(scores.bind({ identity: req.authIdentity, householdId: req.householdId }), req, res);
    } catch (error) {
      if (error.code === 'instruct_denied') return denied(res);
      if (['LIMIT_FILE_SIZE', 'SCORE_TOO_LARGE'].includes(error.code)) return res.status(413).json({ error: 'SCORE_TOO_LARGE' });
      if (refused.has(error.code)) return res.status(422).json({ error: error.code });
      if (error.code === 'material_unavailable') return res.status(422).json({ error: error.message });
      return sendInternalError(res, { error: 'Scores unavailable' });
    }
  };
  router.get('/scores', handle(async (service, req, res) => {
    const { id } = req.query;
    if (Object.keys(req.query).some(name => name !== 'id') || (id !== undefined && typeof id !== 'string')) {
      return res.status(400).json({ error: 'invalid-request' });
    }
    const value = await service.load(id, req.method === 'HEAD');
    if (req.method === 'HEAD') return res.end();
    if (id !== undefined) return res.json({ id: value.id, revision: value.revision, xml: value.xml });
    res.json({ scores: value.scores.map(({ id, title }) => ({ id, title })), folders: value.folders });
  }));
  router.post('/scores', handle(async (service, req, res) => {
    if (crossSiteRefusal(req) || !(req.get('Origin') || req.get('Sec-Fetch-Site') === 'same-origin')) return denied(res);
    await service.access(true);
    const invalid = () => res.status(400).json({ error: 'invalid-request' });
    if (!req.is('multipart/form-data') || Object.keys(req.query).length) return invalid();
    const error = await new Promise(resolve => receive(req, res, resolve));
    if (error?.code === 'LIMIT_FILE_SIZE') throw error;
    if (error || !req.file || Object.keys(req.body).some(name => !['folder', 'filename'].includes(name))
        || typeof req.body.folder !== 'string' || ('filename' in req.body && typeof req.body.filename !== 'string')) return invalid();
    const { id, title, filename } = await service.upload({ buffer: req.file.buffer, originalName: req.file.originalname,
      folder: req.body.folder, filename: req.body.filename });
    res.status(201).json({ id, title, filename });
  }));
}
