import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { cookieValue } from '../../middleware/tokenResolver.mjs';

const nonce = '__Host-daylight_enroll';
const denied = res => res.status(403).json({ code:'enrollment_denied' });

export function createAuthFactorsRouter({ accountFactors }) {
  const router = Router();
  router.use('/enroll', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!req.householdId || req.get('origin') !== 'https://' + req.get('host')) return denied(res);
    next();
  });
  router.post('/enroll/options', async (req, res) => {
    const browserId = randomUUID();
    try {
      const result = await accountFactors.begin({
        purpose:'enroll', householdId:req.householdId, method:req.body?.method, origin:req.get('origin'),
        authorization:req.body?.claim, browserId,
      });
      res.cookie(nonce, browserId, { httpOnly:true, secure:true, sameSite:'strict', path:'/', maxAge:300000 });
      return res.json(result);
    } catch { return denied(res); }
  });
  router.post('/enroll/finish', async (req, res) => {
    try {
      await accountFactors.finish({
        purpose:'enroll', householdId:req.householdId, origin:req.get('origin'), browserId:cookieValue(req,nonce),
        ceremonyId:req.body?.ceremonyId, response:req.body?.response,
      });
      res.clearCookie(nonce, { httpOnly:true, secure:true, sameSite:'strict', path:'/' });
      return res.sendStatus(204);
    } catch { return denied(res); }
  });
  return router;
}
