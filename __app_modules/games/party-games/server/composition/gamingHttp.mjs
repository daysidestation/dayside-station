import { GamingKernelError } from '../../../../../__capabilities/gaming/portable/kernel/index.mjs';
import { authenticatedGamingViewer, createGamingRouter as buildRouter, sessionCreationError } from '../api/gaming.mjs';
import { authorizeGamingSessionCreation } from '../application/runtime/gamingSessionSetup.mjs';

export function createGamingRouter(options) {
  return buildRouter({ ...options, authorizeGamingSessionCreation });
}

const record = value => value && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && value.trim() !== '';

/** Predict only the host check, using the account as scoped sign-in would present it. */
export function gamingSessionNeedsHost({ personId, roles }, body) {
  if (!id(personId) || !Array.isArray(roles) || !roles.every(id)) return false;
  if (!record(body) || sessionCreationError(body) || !id(body.definition_id)) return false;
  if (body.setup !== undefined && !record(body.setup)) return false;
  if (body.seed !== undefined && !Number.isFinite(body.seed)) return false;
  if (body.surface_id !== undefined && typeof body.surface_id !== 'string') return false;
  const { participants = [], seats = [] } = body;
  if (!Array.isArray(participants) || !participants.every(p => record(p) && id(p.id || p.user_id))) return false;
  if (!Array.isArray(seats) || !seats.every(seat => record(seat) && id(seat.id))) return false;
  if (new Set(seats.map(seat => seat.id)).size !== seats.length) return false;
  const viewer = authenticatedGamingViewer({ user: { sub: personId, roles } });
  try {
    authorizeGamingSessionCreation({ viewer, participants, seats });
    return false;
  } catch (error) {
    return error instanceof GamingKernelError && error.code === 'authorization_denied';
  }
}
