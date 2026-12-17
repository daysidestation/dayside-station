const admissions = new WeakMap();
const scoped = new WeakMap();

export async function authorizeSatelliteRequest(req, primary) {
  const proof = admissions.get(req);
  admissions.delete(req);
  if (!proof || !primary || proof.satelliteRegistry.householdId !== primary ||
      proof.satellite !== req.satellite || !proof.satellite.id ||
      await proof.satelliteRegistry.findByToken(proof.token) !== proof.satellite) return false;
  scoped.set(req, proof.satellite);
  return true;
}

export function scopedSatellite(req) { return scoped.get(req); }

/**
 * Express middleware factory for OpenAI-compatible Bearer token auth.
 *
 * Resolves the Authorization header token against ISatelliteRegistry.
 * On success, attaches the satellite object to req.satellite and calls next().
 * On failure, responds 401 with an OpenAI-shaped error body.
 *
 * @param {Object} opts
 * @param {Object} opts.satelliteRegistry  - must expose findByToken(token) → satellite | null
 * @param {Object} [opts.logger]           - structured logger (warn/info); defaults to console
 * @returns {Function} Express middleware (async)
 */
export function satelliteBearerAuth({ satelliteRegistry, logger = console } = {}) {
  if (!satelliteRegistry?.findByToken) {
    throw new Error('satelliteBearerAuth: satelliteRegistry.findByToken required');
  }

  return async function bearerAuth(req, res, next) {
    const auth = req.headers.authorization || req.headers.Authorization;
    if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) {
      logger.warn?.('agents.openai.auth.failed', { code: 'missing_token', ip: req.ip });
      return res.status(401).json({ error: { message: 'missing_token', type: 'auth', code: 'missing_token' } });
    }
    const token = auth.slice(7).trim();
    const satellite = await satelliteRegistry.findByToken(token);
    if (!satellite) {
      logger.warn?.('agents.openai.auth.failed', { code: 'invalid_token', ip: req.ip });
      return res.status(401).json({ error: { message: 'invalid_token', type: 'auth', code: 'invalid_token' } });
    }
    admissions.set(req, { satellite, satelliteRegistry, token });
    req.satellite = satellite;
    next();
  };
}

export default satelliteBearerAuth;
