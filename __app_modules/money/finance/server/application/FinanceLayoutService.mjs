import { fingerprint, isRecord } from '#system/utils/canonicalJson.mjs';
import { validateDashboard } from '../../portable/contracts/finance/dashboard.mjs';

function failure(status, code) {
  return { status, body: { code } };
}

// The session may change while an editor is open, even before the first save.
function revisionFor({ owner, household }, found, value) {
  return fingerprint({ owner, household, found, value: found ? value : undefined });
}

export class FinanceLayoutService {
  constructor(repository) {
    this.repository = repository;
  }

  read(scope) {
    const { owner, household } = scope;
    const { found, value } = this.repository.read(scope);
    const revision = revisionFor(scope, found, value);
    const base = { owner, household, revision, layout: null };
    if (!found || (value?.version === 1 && value.useDefault === true && Object.keys(value).length === 2)) {
      return { ...base, status: 'default' };
    }
    const result = validateDashboard(value);
    return result.ok ? { ...base, status: 'custom', layout: result.layout } : { ...base, status: 'invalid' };
  }

  save(scope, request) {
    if (!isRecord(request) || typeof request.revision !== 'string' || !request.revision
      || Object.keys(request).length !== 2) return failure(422, 'invalid_request');
    const reset = request.useDefault === true;
    if (!reset && !validateDashboard(request.layout).ok) return failure(422, 'invalid_layout');

    // DataService's strict read and atomic replacement are synchronous. Keep the
    // comparison and write in one event-loop turn, including across router instances.
    const current = this.read(scope);
    if (request.revision !== current.revision || (!reset && current.status === 'invalid')) {
      return failure(409, 'dashboard_conflict');
    }
    const value = reset ? { version: 1, useDefault: true } : request.layout;
    if (this.repository.write(scope, value) !== true) return failure(503, 'dashboard_unavailable');
    return { status: 200, body: { ...current, revision: revisionFor(scope, true, value),
      status: reset ? 'default' : 'custom', layout: reset ? null : value } };
  }
}
