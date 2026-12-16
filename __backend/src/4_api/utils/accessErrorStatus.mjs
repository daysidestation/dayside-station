const statuses = new Map([
  ['invalid_binding', 422], ['ambiguous_binding', 422], ['invalid_household_resolution', 422],
  ['invalid_personal_path', 422], ['invalid_membership', 422], ['invalid_login_alias', 422],
  ['invalid_access_resource', 422], ['invalid_session_policy', 422],
  ['last_owner', 409], ['adult_required', 409], ['stale_revision', 409], ['approval_required', 409],
  ['cutover_not_ready', 409], ['bootstrap_consumed', 409], ['identity_import_conflict', 409],
  ['invite_consumed', 409], ['invalid_invite', 404],
  ['unknown_household', 404], ['foreign_resource', 404], ['invalid_bootstrap', 404],
  ['unauthenticated', 401], ['forbidden', 403], ['strong_sign_in_required', 403],
  ['store_unreadable', 503], ['policy_adapter_unavailable', 503], ['household_runtime_unavailable', 503],
]);

export function accessErrorStatus(error) {
  if (error?.name === 'EntityNotFoundError') return 404;
  return statuses.get(error?.code) ?? null;
}
