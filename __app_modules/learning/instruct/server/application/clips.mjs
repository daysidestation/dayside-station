import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { clipPath } from '../../portable/activity.mjs';
import { clipId } from '../domain/Program.mjs';

const denied = () => { throw new ApplicationError('Access denied', { code: 'instruct_denied' }); };
export function clipService({ authorizePlayback, clock, iam, householdId, presentation, screens, catalog }) {
  async function policyRevision(identity, device) {
    const ctx = { ...identity, surface: 'browser' };
    const targets = [
      ['content.read', 'router', 'content'], ['proxy.read', 'router', 'proxy'],
      ...(device ? [['device.write', 'device', device]] : []),
    ];
    let revision;
    for (const [action, type, id] of targets) {
      const decision = await iam.accessService.authorize(ctx, action, { type, id, householdId });
      if (decision.effect !== 'allow' || !Number.isSafeInteger(decision.policyRevision)
        || (revision !== undefined && revision !== decision.policyRevision)) return null;
      revision = decision.policyRevision;
    }
    return await iam.current(identity) ? revision : null;
  }

  async function lookup(identity, text, exact, device) {
    if (typeof text !== 'string' || !text.trim() || text.length > 400 || /[\\%:#?|\x00-\x1f]/.test(text)
      || text.split('/').some(part => !part || part.startsWith('.'))) {
      throw new ApplicationError('Enter a clip filename.', { code: 'invalid_program' });
    }
    const policy = await policyRevision(identity, device);
    if (policy === null) denied();
    const items = await catalog.search(identity, text, exact);
    if (policy !== await policyRevision(identity, device)) denied();
    return { items, policy };
  }

  async function verify(identity, args, target) {
    const { resource: { id, revision }, start, end } = args;
    if (!clipId(id)) return false;
    const device = target && target !== 'overlay' ? target : undefined;
    const { items: [item], policy } = await lookup(identity, id.slice(6), id, device);
    if (item?.revision !== revision || (item.duration && (start >= item.duration || end > item.duration))) return false;
    if (!target) return true;
    const audience = identity.membership.personId;
    const itemId = device ? id : clipPath(id);
    const operation = device ? 'cast' : 'play';
    const grant = await authorizePlayback({ actor: { ...identity, surface: 'browser' }, audience, itemId, operation });
    return grant?.ok && grant.audience === audience && grant.ownerId === householdId && grant.itemId === itemId
      && grant.operation === operation && policy === await policyRevision(identity, device) && grant.expiresAt > clock();
  }

  return {
    verify,
    search: async (identity, text) => (await lookup(identity, text)).items,
    async check(identity, plans) {
      const verified = new Set();
      for (const { activities } of plans) for (const { cues } of activities) for (const cue of cues ?? []) {
        if (cue.operation !== 'clip') continue;
        const key = JSON.stringify(cue.args);
        if (!verified.has(key) && !await verify(identity, cue.args)) {
          throw new ApplicationError('Clip changed or unavailable. Choose the clip and check its timing again.', { code: 'material_unavailable' });
        }
        verified.add(key);
      }
    },
    async targets(identity, requested) {
      const targets = [];
      for (const screen of screens?.() ?? []) {
        if (!screen.capabilities?.screen || (requested && screen.id !== requested)) continue;
        const id = presentation?.resolve(screen.id);
        if (!id || id === 'overlay' || id !== screen.id || (await policyRevision(identity, id)) === null) continue;
        targets.push({ id, name: screen.name || id });
      }
      return targets;
    },
  };
}
