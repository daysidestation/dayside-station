import { awaitReceipt } from './ports/IResultReceipts.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { mayAccess } from './access.mjs';
import { checkId, fields } from '../domain/Program.mjs';
import { applyDecision, humanDecision, pendingReviews, verifiedResult } from '../domain/Progression.mjs';

function denied() {
  throw new ApplicationError('Access denied', { code: 'instruct_denied' });
}

export class RecordOutcome {
  constructor({ store, householdId, iam, school, clock, schedule, lookupOutcome, manualProviders }) {
    Object.assign(this, { store, householdId, iam, school, clock, schedule, lookupOutcome, manualProviders });
  }

  async access({ identity, householdId }, write = false) {
    const actions = ['instruct.reviews.read', 'instruct.enrollments.read', 'instruct.library.read', 'instruct.courses.read'];
    if (write) actions.push('instruct.resolve.write');
    if (householdId !== this.householdId ||
        !await mayAccess(this.iam, identity, actions, { householdId, now: this.clock() })) denied();
  }

  // Only a server-verified native receipt can use participant direction.
  // Manual decisions and review projections always require instructor access.
  async receiptAccess(ctx) {
    if ((ctx.current && !ctx.current()) || (ctx.permitted && !await ctx.permitted())) denied();
    if (!ctx.assignmentId) return this.access(ctx, true);
    const { identity, householdId, participantId } = ctx;
    const actions = ['instruct.assignments.read', 'instruct.sessions.write', 'instruct.observe.read', 'instruct.direct.write'];
    if (householdId !== this.householdId || !participantId ||
      participantId !== (identity.membership.storageKey ?? identity.membership.personId) ||
      !await mayAccess(this.iam, identity, actions, { householdId, now: this.clock() })) denied();
  }

  async commit(ctx, runId, evaluate, retry, authorize = () => this.access(ctx, true)) {
    checkId(runId);
    for (let attempt = 0; ; attempt++) {
      await authorize();
      const run = await this.store.read(runId);
      if (!run || !(await this.school.learners(this.householdId)).some(person => person.id === run.participantId)) denied();
      const now = this.clock();
      const { facts, duplicate } = evaluate(run, now);
      await authorize();
      if (duplicate) return duplicate;
      const { next, receipt } = applyDecision(run, facts, ctx.identity.actor.id, now);
      try {
        await this.store.compareAndSwap(runId, run.revision, next);
        return receipt;
      } catch (error) {
        // Only a competing revision permits a retry. The attempt is always
        // checked against its own snapshot, even if the cursor has moved.
        if (error.code !== 'enrollment_conflict' || attempt >= retry ||
            (await this.store.read(runId))?.revision === run.revision) throw error;
      }
    }
  }

  // Installed providers supply a server-side lookup. The browser receives
  // only bind(), and cannot supply participant evidence or claim a pass.
  async recordOutcome(ctx, receipt, revision) {
    await this.receiptAccess(ctx);
    fields(receipt, ['provider', 'receiptId']);
    const { provider, receiptId } = receipt;
    checkId(receiptId);
    if (!this.lookupOutcome || typeof provider !== 'string') denied();
    const lookup = this.lookupOutcome({ provider, receiptId }, ctx);
    const result = this.schedule ? await awaitReceipt(this.schedule, lookup) : await lookup;
    if (!result || result.provider !== provider || result.receiptId !== receiptId) denied();
    if (ctx.assignmentId && ctx.assignmentId !== result.key) denied();
    if (ctx.participantId && ctx.participantId !== result.participantId) denied();
    if (ctx.expected && Object.entries(ctx.expected).some(([key, value]) => result[key] !== value)) denied();
    return this.commit(ctx, result.runId, run => verifiedResult(run, result, revision), 5, () => this.receiptAccess(ctx));
  }

  bind(ctx) {
    return {
      corrections: async head => {
        await this.access(ctx);
        if (head) return;
        const changes = await this.school.corrections(this.householdId);
        await this.access(ctx);
        return changes;
      },
      list: async head => {
        await this.access(ctx);
        if (head) return [];
        const roster = await this.school.learners(this.householdId);
        const runs = await this.store.list();
        const now = this.clock();
        const items = runs.flatMap(run => {
          const person = roster.find(value => value.id === run.participantId);
          return person ? pendingReviews(run, this.manualProviders, now).map(item => ({
            ...item, name: person.name || person.id,
          })) : [];
        });
        await this.access(ctx);
        return items;
      },
      resolve: input => this.commit(ctx, input.runId, (run, now) =>
        humanDecision(run, input, ctx.identity.actor.id, this.manualProviders, now), 1),
    };
  }
}
