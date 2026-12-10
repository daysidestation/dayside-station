// __backend/src/4_api/middleware/householdResolver.mjs

import { accessErrorStatus } from '../utils/accessErrorStatus.mjs';

/**
 * Middleware that resolves household from request host.
 * Fallback is only available before enrollment without any origin bindings.
 *
 * Reaching the default is a `fallback` only when there was something to miss: an
 * install that maps no hosts and has one household resolves as `only`.
 */
export function householdResolver({
  domainConfig, householdContext, observe = null,
  resolveHousehold, configuredHouseholds, enrolled = () => false,
  resolveTrustedIngress = () => ({ ingressKind: 'browser', credentialHouseholdId: null }),
}) {
  const explicitMap = domainConfig.domain_mapping || {};
  const patterns = domainConfig.patterns || [];
  const resolution = domainConfig.household_resolution ?? {};
  const configuredMode = resolution.mode ?? 'observe';
  if (configuredMode !== 'observe' && typeof resolveHousehold !== 'function') {
    throw new Error('Household resolution must be configured for enforcement');
  }
  const mapsHosts = Object.keys(explicitMap).length > 0 || patterns.length > 0;
  const unmatched = householdId => (!mapsHosts && householdContext.isOnly?.(householdId) ? 'only' : 'fallback');
  const normalized = new Map();
  const ambiguous = new Set();
  for (const [host, id] of Object.entries(explicitMap)) {
    const key = host.toLowerCase();
    if (normalized.has(key) && normalized.get(key) !== id) ambiguous.add(key);
    normalized.set(key, id);
  }

  return (req, res, next) => {
    const host = req.headers.host || '';

    const isolated = configuredHouseholds?.length > 1 || enrolled();
    const mode = isolated && configuredMode === 'observe' ? 'strict' : configuredMode;
    if (isolated || mode === 'strict' || normalized.size || patterns.length) {
      const override = [req.body, req.query].some(input => input &&
        ['ownerId', 'homeId', 'actingId', 'ownerHouseholdId'].some(key => Object.hasOwn(input, key)));
      const origin = req.headers.origin;
      if (origin !== undefined && ![`https://${host}`, `http://${host}`].includes(origin)) {
        return res.status(404).json({ error: 'Household not found' });
      }
      if (override || req.headers['x-owner-id'] !== undefined) {
        return res.status(404).json({ error: 'Household not found' });
      }
    }
    let source;
    let ingressKind = 'browser';
    if (mode === 'observe') {
      const key = host.toLowerCase();
      if (ambiguous.has(key)) return res.status(404).json({ error: 'Household not found' });
      const exact = normalized.get(key);
      const pattern = exact ? null : matchPatterns(host, patterns);
      if (!exact && !pattern && (normalized.size || patterns.length)) {
        return res.status(404).json({ error: 'Household not found' });
      }
      req.householdId = exact || pattern || householdContext.resolve();
      source = exact ? 'exact' : pattern ? 'pattern' : unmatched(req.householdId);
    } else {
      const key = host.toLowerCase();
      if (ambiguous.has(key)) return res.status(404).json({ error: 'Household not found' });
      const exact = normalized.get(key) ?? null;
      try {
        const ingress = resolveTrustedIngress(req);
        ingressKind = ingress.ingressKind;
        req.householdId = resolveHousehold({
          mode, configuredHouseholds, originHouseholdId: exact, singleHouseholdId: resolution.single_household,
          ingressKind, credentialHouseholdId: ingress.credentialHouseholdId,
        });
      } catch (error) {
        if (accessErrorStatus(error) === 404) return res.status(404).json({ error: 'Household not found' });
        return next(error);
      }
      source = exact ? 'exact' : 'unresolved-by-router';
    }
    if (observe) {
      req.accessObservation = {
        resolution: source,
        householdId: req.householdId ?? null,
      };
      observe({ host, ...req.accessObservation });
    }

    // 3. Validate household exists
    if (!householdContext.exists(req.householdId)) {
      return res.status(404).json({
        error: 'Household not found',
        household: req.householdId,
      });
    }

    // 4. Attach household context
    req.household = householdContext.household(req.householdId);
    req.householdBinding = Object.freeze({
      mode, ingressKind, isolated,
      mapped: source === 'exact' && !ambiguous.has(host.toLowerCase()),
      designated: mode === 'single' && ingressKind === 'designated-single',
    });

    next();
  };
}

/**
 * Match host against regex patterns to extract household.
 */
export function matchPatterns(host, patterns) {
  for (const { regex } of patterns) {
    const match = host.match(new RegExp(regex));
    if (match?.groups?.household) {
      return match.groups.household;
    }
  }
  return null;
}
