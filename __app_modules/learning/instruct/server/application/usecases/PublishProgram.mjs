import { ValidationError } from '#domains/core/errors/index.mjs';
import { choices, forecast } from '../../../portable/term.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { mayAccess } from '../access.mjs';
import { changeProgram, checkId, fields, pinned, plansOf, resolvePlan, validateDefinition } from '../../domain/Program.mjs';
import { checkMaterials } from '../materials.mjs';

function validateRef(ref) {
  fields(ref, ['id', 'revision']);
  checkId(ref.id);
}

// Bind the verified session to each invocation, never to a household singleton.
export class PublishProgram {
  constructor({ store, school, clock, householdId, iam, providers, activities, clips, logger }) {
    Object.assign(this, { store, school, clock, householdId, iam, providers, activities, clips, logger });
  }

  bind({ identity, householdId }) {
    const access = async (...writes) => {
      const actions = ['instruct.library.read', 'instruct.courses.read', ...writes];
      const target = { householdId, now: this.clock() };
      if (householdId !== this.householdId || !await mayAccess(this.iam, identity, actions, target)) {
        throw new ApplicationError('Access denied', { code: 'instruct_denied' });
      }
    };
    const check = async plans => {
      const activities = plans.flatMap(plan => plan.activities.flatMap(activity =>
        choices(activity).map(config => ({ provider: activity.provider, config }))));
      await checkMaterials(this, identity, activities);
      for (const plan of plans) for (const activity of plan.activities) {
        const native = this.activities?.get(activity.provider);
        if (native?.validateCues && choices(activity).some(config => !native.validateCues(config, activity.cues))) {
          throw new ApplicationError('Choose exactly one complete video without trimming or repeat.', { code: 'material_unavailable' });
        }
      }
      if (plans.some(plan => plan.activities.some(activity => activity.cues?.some(cue => cue.operation === 'clip')))) {
        if (!this.clips) throw new ApplicationError('Clip catalog unavailable.', { code: 'material_unavailable' });
        await this.clips.check(identity, plans);
      }
    };
    const load = async ref => {
      validateRef(ref);
      return pinned(await this.store.read(ref), ref.revision);
    };
    const save = async (action, id, expectedRevision, change) => {
      await access(action);
      checkId(id);
      if (change.draft) validateDefinition(change.draft);
      if (change.ref) validateRef(change.ref);
      const current = await this.store.read({ id });
      const row = changeProgram(current, expectedRevision, change);
      if (!change.retire) await check(plansOf(change.draft ?? pinned(row, change.adopt)));
      await access(action);
      await this.store.save(row, expectedRevision);
      this.logger?.info?.('instruct.library.saved', { action, actor: identity.actor.id, id, revision: row.revision });
      return { id, revision: change.publish ? row.versions.length : row.revision };
    };
    return {
      clip: async (resource, range) => {
        await access();
        return this.clips.media(identity, resource, range, access);
      },
      library: async (checkOnly, clip, provider) => {
        await access();
        if (provider !== undefined) {
          const native = this.activities?.get(provider);
          const verify = async () => {
            if (clip !== undefined || !native?.library || !await native.permitted?.(identity)) {
              throw new ApplicationError('Access denied', { code: 'instruct_denied' });
            }
          };
          await verify();
          const materials = checkOnly ? [] : await native.library();
          await verify();
          await access();
          return { materials, programs: [] };
        }
        if (checkOnly) return { materials: [], programs: [] };
        if (clip !== undefined) {
          const clips = await this.clips.search(identity, clip);
          await access();
          return { clips, programs: [], materials: [] };
        }
        const materials = await this.school.materials({ householdId });
        const programs = await this.store.list();
        await access();
        return { programs, materials };
      },
      saveDraft: (draft, expected) => save('instruct.draft.write', draft?.id, expected, { draft }),
      publish: (draft, expected) => save('instruct.publish.write', draft?.id, expected, { draft, publish: true }),
      adopt: (ref, expected) => save('instruct.adopt.write', ref?.id, expected, { ref, adopt: ref?.revision }),
      retire: (id, expected) => save('instruct.retire.write', id, expected, { retire: true }),
      resolvePlan: async (ref, overrides) => {
        await access();
        const plan = resolvePlan(await load(ref), overrides);
        await check([plan]);
        await access();
        return plan;
      },
      preview: async input => {
        await access();
        fields(input, ['draft', 'ref', 'mode', 'term']);
        if (input.term !== undefined && !input.ref) throw new ValidationError('Choose a published revision', { code: 'invalid_program' });
        const { draft, ref, mode } = input;
        if (ref !== undefined && draft !== undefined) throw new ApplicationError('Choose one lesson', { code: 'invalid_program' });
        if (ref === undefined) validateDefinition(draft);
        const value = ref === undefined ? draft : await load(ref);
        const plans = plansOf(value).map(({ id }) => resolvePlan(value, { planId: id, mode }));
        await check(plans);
        let term;
        if (input.term !== undefined) {
          try {
            term = forecast(plans, input.term, { now: this.clock() });
          } catch (error) {
            if (!(error instanceof RangeError)) throw error;
            throw new ValidationError(error.message, { code: 'invalid_program' });
          }
        }
        await access();
        return { plans, term };
      },
    };
  }
}
