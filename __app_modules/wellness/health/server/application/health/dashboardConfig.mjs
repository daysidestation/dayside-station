import { fingerprint } from '#system/utils/canonicalJson.mjs';
import { validateDashboard } from '../../../portable/contracts/health/dashboard.mjs';

export const dashboardRevision = fingerprint;

export function resolveDashboard({ found, value }) {
  if (!found) return { layout: null, revision: 'absent', status: 'default' };
  if (value?.version === 1 && value.useDefault === true && Object.keys(value).length === 2) {
    return { layout: null, revision: dashboardRevision(value), status: 'default' };
  }
  const result = validateDashboard(value);
  if (!result.ok) return { layout: null, revision: null, status: 'invalid' };
  return { layout: result.layout, revision: dashboardRevision(value), status: 'custom' };
}
