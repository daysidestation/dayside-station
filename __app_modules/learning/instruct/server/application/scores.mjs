import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { mayAccess } from './access.mjs';

// A deliberately narrow score port. Instruct cannot edit or approve a
// household Learn plan, read practice histories or use Admin credentials.
export function scorePreparation({ scores, iam, householdId, clock }) {
  return {
    bind(ctx) {
      async function access(write = false) {
        const actions = ['instruct.courses.read', 'instruct.library.read', 'instruct.scores.read'];
        if (write) actions.push('instruct.scores.write');
        if (ctx.householdId !== householdId || !await mayAccess(iam, ctx.identity, actions, { householdId, now: clock() })) {
          throw new ApplicationError('Access denied', { code: 'instruct_denied' });
        }
      }
      return {
        access,
        async load(id, head) {
          await access();
          if (head) return {};
          const data = id === undefined ? await scores.catalog() : await scores.read(id);
          await access();
          if (!data) throw new ApplicationError('Choose an available score.', { code: 'material_unavailable' });
          return data;
        },
        async upload(input) {
          await access(true);
          const result = await scores.upload(input, () => access(true));
          await access(true);
          if (!result) throw new ApplicationError('Score upload unavailable.', { code: 'material_unavailable' });
          return result;
        },
      };
    },
  };
}
