import { DaysideAPI } from '@/lib/api.mjs';
import { GAMING_ROUTES } from '../../../../../__capabilities/gaming/browser/platform/api/gamingRoutes.js';

// The gaming environment this app is.
const ENVIRONMENT = 'party-games';

export async function fetchBoot({ diagnosticSessionId = null, sessionId = null, allowCatalogFailure = Boolean(sessionId) } = {}) {
  if (diagnosticSessionId && !diagnosticSessionId.startsWith('diagnostic:')) throw new Error('Diagnostic session id must use the diagnostic: prefix');
  if (diagnosticSessionId && sessionId) throw new Error('Only one session attachment may be requested');
  const attachedSessionId = diagnosticSessionId || sessionId;
  const [profile, catalog, attachedSession] = await Promise.all([
    DaysideAPI(GAMING_ROUTES.environmentProfile(ENVIRONMENT)).then(value => ({value}), error => ({error})),
    DaysideAPI(GAMING_ROUTES.environmentCatalog(ENVIRONMENT)).catch(error => ({error})),
    attachedSessionId ? DaysideAPI(GAMING_ROUTES.session(encodeURIComponent(attachedSessionId))) : null,
  ]);
  const frozenAttachment = Boolean(sessionId && allowCatalogFailure && attachedSession?.header?.launch?.participant_launch);
  if (profile.error && !frozenAttachment) throw profile.error;
  if (catalog?.error && !frozenAttachment) throw catalog.error;
  const config = profile.value || {};
  const entries = catalog?.entries ?? [];
  const invalidCatalog = !Array.isArray(entries) || entries.some(entry => !entry || typeof entry !== 'object' || Array.isArray(entry));
  if (invalidCatalog && !frozenAttachment) throw new Error('Invalid game catalog');
  const sets = (invalidCatalog ? [] : entries).map((entry) => ({
    ...entry,
    game: entry.experience_id,
    setId: entry.content_id,
    definitionId: entry.definition_id,
    setupProfile: entry.setup_profile || { kind: entry.setup || 'none' },
    roundCount: entry.round_count,
  }));
  return { config, sets, catalogUnavailable:Boolean(profile.error || catalog?.error || invalidCatalog), attachedSession, diagnosticSession: diagnosticSessionId ? attachedSession : null };
}

export function createSession({ definitionId, seats = [], teams = null, hostMode = 'human', setupProfile = {}, historyPolicy = null, presentation = null, presentationField = null }) {
  const resolvedSeats = teams || seats;
  const participants = resolvedSeats.flatMap((seat) => seat.members || []);
  const setup = {
    ...(resolvedSeats.length > 0 ? { seats: resolvedSeats } : {}),
    ...(['teams', 'individuals-or-teams'].includes(setupProfile.kind) && resolvedSeats.length > 0 ? { teams: resolvedSeats } : {}),
    ...(setupProfile.host_modes ? { host: { mode: hostMode } } : {}),
    ...(setupProfile.verifier === 'opponent'
      ? { verifier_id: resolvedSeats[1]?.members?.[0]?.id || resolvedSeats[1]?.members?.[0]?.user_id || null }
      : {}),
    ...(historyPolicy === 'disabled' ? { history_policy: 'disabled' } : {}),
    // The setup field a per-person presentation goes in is the manifest's to name.
    ...(presentation && presentationField ? { [presentationField]: presentation } : {}),
  };
  return DaysideAPI(GAMING_ROUTES.sessions(), {
    definition_id: definitionId,
    surface_id: 'party-games',
    seats: resolvedSeats, setup, participants,
  }, 'POST');
}

export function printHostPacket(id) { return DaysideAPI(GAMING_ROUTES.hostPacketPrint(id), {}, 'POST'); }

// Explicit session links remain attachable; automatic local recovery follows the
// currently authored setup revision so an old setup cannot replace new defaults.
export function canResumeSavedSession(session, set) {
  const revision = set?.setupProfile?.setup_revision;
  return !revision || session?.state?.set?.party_games?.setup_revision === revision;
}

export function restartSession(sessionId) { return DaysideAPI(GAMING_ROUTES.sessionRestart(encodeURIComponent(sessionId)), {}, 'POST'); }
