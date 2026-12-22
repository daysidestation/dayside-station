import { Router, json } from 'express';
import { accessErrorStatus } from '../../utils/accessErrorStatus.mjs';

const routeAuthority = new WeakMap();

export function createOperatorRouter({ authority, extractProof, allowOperation }) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use(json({ limit: '4kb' }));

  // The installed listener and the independent reader use these exact route
  // handlers. LocalOperatorAuthority still verifies both keys on recovery.
  const guarded = (proofKind, execute) => {
    const handler = async (req, res) => {
      if (proofKind !== 'delegated-cli' && allowOperation && !allowOperation(req.route.path.slice(1), proofKind)) return res.status(403).json({ code: 'forbidden' });
      const offline = proofKind === 'recovery' ? req.get('X-Dayside-Recovery-Key') : undefined;
      res.json(await execute(req, extractProof(req), offline));
    };
    routeAuthority.set(handler, proofKind);
    return handler;
  };
  router.get('/preflight', guarded('operator', (_req, proof) => authority.preflight(proof)));
  router.get('/stale-grants', async (req, res) => {
    res.json(await authority.staleGrants(extractProof(req)));
  });
  router.post('/authorize-cli', guarded('delegated-cli', (req, proof) => authority.authorizeCli(req.body, proof)));
  router.get('/surface-inventory', guarded('operator', (_req, proof) => authority.surfaceInventory(proof)));
  router.post('/import-memberships', guarded('operator', (req, proof) => authority.applyMembershipImport(req.body ?? {}, proof)));
  router.post('/confirm-adult', guarded('operator', (req, proof) => authority.confirmAdult(req.body ?? {}, proof)));
  router.post('/bootstrap-installation-owner', guarded('operator', (req, proof) => {
    const { householdId, personId } = req.body ?? {};
    return authority.bootstrapInstallationOwner({ householdId, personId }, proof);
  }));
  router.post('/bootstrap-owner', guarded('operator', (req, proof) => authority.bootstrapOwner(req.body ?? {}, proof)));
  router.post('/recover-owner', guarded('recovery', (req, proof, offline) => authority.recoverOwner(req.body ?? {}, proof, offline)));
  router.post('/factor-enrollment', guarded('operator', (req, proof) => authority.factorEnrollment(req.body ?? {}, proof)));
  router.post('/recover-factor', guarded('recovery', (req, proof, offline) => authority.recoverFactor(req.body ?? {}, proof, offline)));
  for (const operation of ['preview', 'activate', 'rollback']) {
    router.post('/' + operation, guarded('operator', (req, proof) => authority.runCutover(operation, req.body ?? {}, proof)));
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

// Construct the same private router without invoking a handler or loading a
// credential. Read the mounted method/path and its enforcement closure marker.
export function inspectOperatorRoutes() {
  return createOperatorRouter({}).stack.flatMap(({ route }) => route?.stack.map(layer => ({
    method: layer.method, operation: route.path.slice(1), authority: routeAuthority.get(layer.handle) ?? null,
  })) ?? []);
}
