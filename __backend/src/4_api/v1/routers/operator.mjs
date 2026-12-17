import { Router, json } from 'express';
import { accessErrorStatus } from '../../utils/accessErrorStatus.mjs';

export function createOperatorRouter({ authority, extractProof }) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use(json({ limit: '4kb' }));

  router.get('/preflight', async (req, res) => {
    res.json(await authority.preflight(extractProof(req)));
  });
  router.get('/stale-grants', async (req, res) => {
    res.json(await authority.staleGrants(extractProof(req)));
  });
  router.post('/authorize-cli', async (req, res) => {
    res.json(await authority.authorizeCli(req.body, extractProof(req)));
  });
  router.get('/surface-inventory', async (req, res) => {
    res.json(await authority.surfaceInventory(extractProof(req)));
  });
  router.post('/import-memberships', async (req, res) => {
    res.json(await authority.applyMembershipImport(req.body ?? {}, extractProof(req)));
  });
  router.post('/confirm-adult', async (req, res) => {
    res.json(await authority.confirmAdult(req.body ?? {}, extractProof(req)));
  });
  router.post('/bootstrap-installation-owner', async (req, res) => {
    const { householdId, personId } = req.body ?? {};
    res.json(await authority.bootstrapInstallationOwner({ householdId, personId }, extractProof(req)));
  });
  router.post('/bootstrap-owner', async (req, res) => {
    res.json(await authority.bootstrapOwner(req.body ?? {}, extractProof(req)));
  });
  router.post('/recover-owner', async (req, res) => {
    res.json(await authority.recoverOwner(req.body ?? {}, extractProof(req), req.get('X-Dayside-Recovery-Key')));
  });
  router.post('/factor-enrollment', async (req, res) => {
    res.json(await authority.factorEnrollment(req.body ?? {}, extractProof(req)));
  });
  router.post('/recover-factor', async (req, res) => {
    res.json(await authority.recoverFactor(req.body ?? {}, extractProof(req), req.get('X-Dayside-Recovery-Key')));
  });
  for (const operation of ['preview', 'activate', 'rollback']) {
    router.post('/' + operation, async (req, res) => {
      res.json(await authority.runCutover(operation, req.body ?? {}, extractProof(req)));
    });
  }
  router.use((error, _req, res, next) => {
    const status = accessErrorStatus(error);
    if (!status) return next(error);
    return res.status(status).json({ code: error.code ?? 'unknown_household',
      ...(error.code === 'cutover_not_ready' && Array.isArray(error.details) && { blockers: error.details }),
    });
  });
  return router;
}
