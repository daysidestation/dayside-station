import { asyncHandler } from '#system/http/middleware/index.mjs';

const nonEmpty = value => typeof value === 'string' && value.length > 0;

/** What devices have open: the reads (one device, or all of them) and the reports a device's own page or app sends. */
export function mountActivityRoutes(router, { activityService, deviceScreens = null, logger = console }) {
  // Only the installed access dispatcher can supply activityAccess. The
  // legacy socket identifies browsers by self-assertion, so subscriptions
  // wait on this same authenticated read and renew authorization at send.
  const readActivities = asyncHandler(async (req,res) => {
    res.set('Cache-Control','private, no-store');
    const {version,view='summary',revision,cursor,since} = req.query;
    const canonical = id => activityService?.canonicalId?.(id) ?? id;
    const id = req.params.deviceId && canonical(req.params.deviceId);
    const decimal = v => typeof v === 'string' && /^(0|[1-9]\d*)$/.test(v) && Number.isSafeInteger(Number(v));
    if (version !== '1' || !['summary','detail','extended'].includes(view)
      || (revision !== undefined && !decimal(revision))
      || (cursor !== undefined && (!decimal(cursor) || revision === undefined || view === 'summary'))
      || (since !== undefined && (!decimal(since) || revision !== undefined || view !== 'summary'))
      || (!id && (view !== 'summary' || revision !== undefined || since !== undefined))) return res.sendStatus(400);
    // Without either there is nobody to say no: that is a fault, and so is a check that throws. 403 is only for a caller who may not.
    if (!activityService || !req.activityAccess) return res.sendStatus(503);
    // One device that cannot be told of now does not end the read of the others.
    const readerOf = async deviceId => { try { return await req.activityAccess(deviceId); } catch { return null; } };
    try {
      let principal = await req.activityAccess(id);
      if (!principal?.canView) return res.sendStatus(req.activityAccess.refusal?.(id) ?? 403);
      if (!id) {
        // A device this viewer may not see, or that cannot be told of now, is left out and counted.
        let devices = [];
        let withheld = 0;
        for (const deviceId of activityService.knownDeviceIds()) {
          // An old name: the device answers under its own.
          if (canonical(deviceId) !== deviceId) continue;
          const reader = await readerOf(deviceId);
          if (!reader?.canView) { withheld += 1; continue; }
          if (reader.policyRevision !== principal.policyRevision) return res.sendStatus(409);
          const page = activityService.summary(deviceId,reader);
          if (typeof page.status === 'number') { withheld += 1; continue; }
          devices.push(page);
        }
        // A device revoked while this was read is left out too. Discard the
        // whole if any decision belongs to another policy revision.
        const allowed = [];
        for (const page of devices) {
          const fresh = await readerOf(page.deviceId);
          if (!fresh?.canView) { withheld += 1; continue; }
          if (fresh.policyRevision !== principal.policyRevision) return res.sendStatus(409);
          allowed.push(page);
        }
        devices = allowed;
        const fleet = await req.activityAccess();
        if (!fleet?.canView) return res.sendStatus(403);
        if (fleet.policyRevision !== principal.policyRevision) return res.sendStatus(409);
        return res.json({devices,withheld});
      }
      if (since !== undefined && activityService.revision(id) === Number(since)) {
        await new Promise(resolve => {
          const cancel = activityService.subscribe(changed => { if (changed === (deviceScreens?.deviceOf(id) ?? id)) finish(); });
          const timer = setTimeout(finish,5000);
          res.once('close',finish);
          function finish() {
            clearTimeout(timer);
            cancel();
            res.off('close',finish);
            resolve();
          }
        });
        if (res.destroyed) return;
        principal = await req.activityAccess(id);
        if (!principal?.canView) return res.sendStatus(403);
      }
      if (canonical(req.params.deviceId) !== id) return res.sendStatus(403);
      if (revision !== undefined && activityService.revision(id) !== Number(revision)) return res.sendStatus(409);
      const page = view === 'summary' ? activityService.summary(id,principal)
        : view === 'extended' ? activityService.extended(id,principal,cursor)
        : activityService.page(id,principal,view,cursor);
      if (revision !== undefined && page.revision !== undefined && page.revision !== Number(revision)) return res.sendStatus(409);
      if (typeof page.status === 'number') return res.sendStatus(page.status);
      return res.json(page);
    } catch {
      logger.warn?.('device-activity.read-failed',{view});
      return res.sendStatus(503);
    }
  });
  router.get('/activities',readActivities);
  router.get('/:deviceId/activities',readActivities);

  let generation = 0;
  router.post('/:deviceId/activities',asyncHandler(async (req,res) => {
    res.set('Cache-Control','private, no-store');
    const {deviceId} = req.params;
    const {protocol,action,slot,instanceId,lease,revision,report} = req.body ?? {};
    if (req.query.version !== '1' || protocol !== 'device-activities.v1') return res.sendStatus(400);
    if (!activityService || !req.activityAccess) return res.sendStatus(503);
    let sender;
    try { sender = await req.activityAccess(deviceId); } catch { return res.sendStatus(503); }
    if ((activityService.canonicalId?.(deviceId) ?? deviceId) !== deviceId
        || sender?.deviceId !== deviceId || !sender.connectionId) return res.sendStatus(req.activityAccess.refusal?.(deviceId) ?? 403);
    const {connectionId} = sender;
    try {
      if (action === 'open') {
        if (!['browser','native','native-ui'].includes(slot) || !nonEmpty(instanceId) || instanceId.length > 128) return res.sendStatus(400);
        const token = activityService.open({deviceId:deviceScreens?.addressOf(deviceId) ?? deviceId,connectionId,slot,instanceId,generation:++generation});
        return res.json({lease:token,serverTime:Date.now()});
      }
      if (!activityService.owns(lease,connectionId)) return res.status(403).json({code:'ACTIVITY_LEASE_LOST'});
      if (action === 'close') {
        activityService.close(lease);
        return res.sendStatus(204);
      }
      if (action !== 'replace' || report?.mode !== 'full') return res.sendStatus(400);
      const snapshot = activityService.replace(lease,revision,report);
      return res.json({revision:snapshot.revision,serverTime:Date.now()});
    } catch (error) {
      logger.warn?.('device-activity.report-rejected',{deviceId,action,reason:error.message});
      return res.status(409).json({serverTime:Date.now()});
    }
  }));
}
