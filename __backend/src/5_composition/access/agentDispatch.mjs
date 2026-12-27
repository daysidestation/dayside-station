import { nativeAgentRun } from './routerPolicies.mjs';
import { authorizeSatelliteRequest } from '../../../../__capabilities/agent-runtime/server/api/middlewares/satelliteBearerAuth.mjs';

const safe = key => typeof key === 'string' && key !== 'default' && /^[a-zA-Z0-9_-]{1,120}$/.test(key);
const memory = req => safe(req.params?.agentId) && safe(req.params?.userId) ? req.params.userId : null;
const coach = req => req.params?.username;
const run = req => {
  // Native requests propagate arbitrary context into agent tools. Restrict it
  // to an explicit owner and optional conversation identifier.
  const context = req.body?.context;
  if (!safe(context?.userId) || Object.keys(context).some(k => !['userId', 'threadId'].includes(k))) return null;
  if ([context.threadId, req.body?.threadId].some(id => id != null && !safe(id))) return null;
  return context.userId;
};
const assignment = req => {
  const { userId, context } = req.body ?? {};
  return safe(userId) && safe(req.params?.assignmentId) &&
    ['health-coach', 'lifeplan-guide'].includes(req.params?.agentId) &&
    (!context || Object.keys(context).length === 0) ? userId : null;
};

export function agentBinding(path, policy) {
  if (policy.scope !== 'person' || !policy.callerKinds.includes('account')) return false;
  if (policy.owner === 'health-coach' && path === '/api/v1/admin/health-coach/members/:username/config/:document') return coach;
  if (policy.owner !== 'agents') return false;
  if (/^\/api\/v1\/agents\/:agentId\/memory\/:userId(?:\/:key)?$/.test(path)) return memory;
  const execution = nativeAgentRun(path);
  if (execution && policy.id === execution.id && policy.kind === execution.kind && policy.authority === execution.authority) return run;
  if (path === '/api/v1/agents/:agentId/assignments/:assignmentId/run') return assignment;
  return false;
}

export function satelliteBinding(path, policy) {
  return policy.owner === 'ai' && policy.scope === 'system' && policy.callerKinds.includes('service')
    && ['/v1/models', '/v1/chat/completions'].includes(path);
}

export function permitsSatellite({ ctx, resource }) {
  return ctx.actor?.kind === 'service' && resource.type === 'satellite' && resource.id === ctx.actor.id;
}

export async function authorizeSatellite({ req, res, invoke, primary }) {
  res.set('Cache-Control', 'private, no-store');
  try {
    if (!await authorizeSatelliteRequest(req, primary)) return res.sendStatus(403);
  } catch { return res.sendStatus(503); }
  return invoke();
}
