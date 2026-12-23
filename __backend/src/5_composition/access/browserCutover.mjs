import { installedBuild } from '#adapters/auth/InstalledBuild.mjs';
import { selectPolicy, verifiedRelease } from '#apps/auth/AccessCutover.mjs';
import { readRelease, YamlAccessCutoverStore } from '#adapters/auth/YamlAccessCutoverStore.mjs';

const closed = () => Object.assign(new Error('This access surface is closed'), { status: 503, code: 'access_surface_unavailable' });
const stale = () => Object.assign(new Error('Access surface revision changed'), { status: 409, code: 'stale_revision' });

export function legacyCredentialHousehold(ids, iam) {
  const hasScopedSessions = Object.values(iam?.households ?? {}).some(config => config?.sessions === 'scoped');
  if (ids.length === 1 && iam?.release_revision === undefined && !hasScopedSessions) return ids[0];
  return undefined;
}

export function createInstallationRollout({ ids, iam, dataService, runningBuild }) {
  const scopedHouseholds = ids.filter(id => iam?.households?.[id]?.sessions === 'scoped');
  const revision = iam?.release_revision;
  const required = ids.length !== 1 || revision !== undefined;
  if (required && revision && runningBuild === undefined) {
    try { runningBuild = installedBuild(); } catch { runningBuild = null; }
  }
  function current() {
    if (!revision || !ids.length || scopedHouseholds.length !== ids.length) return {};
    try {
      const snapshot = readRelease(dataService.system, revision);
      const control = dataService.system.readStrictEntry('auth/iam-rollout');
      if (control.found) return { enabled: control.value.enabled, revision, snapshot, runningBuild };
    } catch { /* Keep diagnostics available when the release is unreadable. */ }
    return {};
  }
  // One review reads the release once. Every other decision reads it afresh.
  function currentFor(review) {
    if (!review) return current();
    if (!review.has(current)) review.set(current, current());
    return review.get(current);
  }
  return {
    required, scopedHouseholds,
    available: () => !required || verifiedRelease(current()),
    selectPolicy: required ? ({ operation, review = null }) => selectPolicy({ ...currentFor(review), operation }) : null,
  };
}

export function createBrowserCutover({ dataService, householdExists, configuredMode, logger, rollout, installationHousehold }) {
  const store = new YamlAccessCutoverStore({ dataService });
  function state(householdId, surfaceId) {
    if (!householdExists(householdId)) return {};
    try {
      const record = store.read(householdId).history.findLast(change => change.surfaceId === surfaceId);
      return record ?? { mode: configuredMode(householdId, surfaceId), revision: 0 };
    } catch {
      logger?.error?.('access.cutover.unreadable', { householdId, surfaceId });
      return { mode: 'closed' };
    }
  }

  return {
    selectPolicy: rollout?.selectPolicy,
    requiresFactor(householdId, surfaceId) {
      const entry = state(householdId, surfaceId);
      if (entry.mode === 'closed') throw closed();
      if (entry.mode !== 'enforce') return false;
      const choice = entry.decisions?.['second-factor']?.choice;
      if (!['required', 'password-only'].includes(choice)) throw closed();
      return choice === 'required';
    },
    requireStrongSignIn(ctx, action, runtime) {
      const { signInSurface, scope } = action;
      const entry = state(ctx.householdId, signInSurface);
      const installation = scope === 'system' && installationHousehold && installationHousehold !== ctx.householdId
        ? state(installationHousehold, signInSurface) : null;
      if ([entry, installation].some(record => record?.mode === 'closed')) return 'access_surface_unavailable';
      const required = [entry, installation].some(record => record?.mode === 'enforce'
        && record.decisions?.['second-factor']?.choice === 'required');
      if (!required) return null;
      if (!runtime || !runtime.availableFor(ctx.householdId)) return 'policy_adapter_unavailable';
      return runtime.hasCurrentSignIn(ctx) ? null : 'strong_sign_in_required';
    },
    surface(surfaceId) {
      return {
        enabledFor: ({ householdId }) => ['enforce', 'closed'].includes(state(householdId, surfaceId).mode),
        revisionFor(householdId) {
          const current = state(householdId, surfaceId);
          return current.mode === 'closed' ? null : current.revision ?? null;
        },
        captureAvailability(householdId) {
          const before = state(householdId, surfaceId);
          if (before.mode === 'closed') throw closed();
          return () => {
            const current = state(householdId, surfaceId);
            if (current.mode === 'closed') throw closed();
            if (current.revision !== before.revision || current.mode !== before.mode) throw stale();
          };
        },
      };
    },
  };
}
