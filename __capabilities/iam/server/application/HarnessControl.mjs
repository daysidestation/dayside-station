/**
 * What a harness may ask of a synthetic installation. Every request is decided by the
 * ordinary access service on a `harness.*` action, which also writes the audit row.
 */
const ok = body => ({ status: 200, body });
const bad = (code, status = 400) => ({ status, body: { code } });

export class HarnessControl {
  constructor({ runs, accessService, installationId, householdId, clock, issueToken, reader, states, jobs, functions, inject }) {
    Object.assign(this, { runs, accessService, installationId, householdId, clock, issueToken, reader, states, jobs, functions, inject });
    this.operations = {
      'GET /run': { capability: null, run: scope => ok({ runId: scope.runId, installationId, capabilities: scope.held, expiresAt: scope.expiresAt }) },
      'DELETE /run': { capability: null, run: scope => { runs.revoke(scope); return ok({ revoked: true }); } },
      'GET /clock': { capability: 'clock', run: () => ok(this.#time()) },
      'POST /clock': { capability: 'clock', run: (_scope, input) => this.#moveClock(input) },
      'GET /state': { capability: 'read', run: (_scope, input) => this.#readState(input) },
      'PUT /state': { capability: 'write', run: (_scope, input) => this.#writeState(input) },
      'GET /files': { capability: 'read', run: (_scope, input) => found(reader.file(input.path)) },
      'GET /database': { capability: 'read', run: (_scope, input) => found(reader.database(input.path, input.table)) },
      'GET /logs': { capability: 'read', run: (_scope, input) => ok({ entries: reader.logs(input) }) },
      'GET /effects': { capability: 'read', run: (_scope, input) => ok({ entries: reader.effects(input) }) },
      'GET /audit': { capability: 'read', run: scope => ok({ entries: reader.audit(scope.runId) }) },
      'GET /metrics': { capability: 'read', run: () => ok(reader.metrics()) },
      'GET /jobs': { capability: 'read', run: async () => ok({ jobs: await jobs.list() }) },
      'POST /jobs': { capability: 'execute', run: async (_scope, input) => found(await jobs.run(input.id)) },
      'POST /functions': { capability: 'execute', run: async (_scope, input) => (Object.hasOwn(functions, input.name)
        ? ok({ result: await functions[input.name]() ?? null }) : bad('unknown_function', 404)) },
      'POST /inject': { capability: 'inject', run: (_scope, input) => this.#injectInput(input) },
      'POST /personas': { capability: 'impersonate', run: (scope, input) => this.#assume(scope, input) },
      'POST /installations': { capability: 'provision', run: (scope, input) => {
        const permit = runs.permit(scope, input.name);
        return permit ? ok({ permit }) : bad('invalid_name');
      } },
    };
  }

  async handle({ token, operation, input }) {
    const scope = this.runs.authenticate(token);
    if (!scope) return bad('unauthenticated', 401);
    const entry = Object.hasOwn(this.operations, operation) ? this.operations[operation] : null;
    if (!entry) return bad('not_found', 404);
    if (!entry.capability) return entry.run(scope, input);
    try {
      return await this.accessService.runAuthorized({
        ctx: this.runs.contextFor(scope), action: 'harness.' + entry.capability,
        resource: { type: 'harness', id: this.installationId, householdId: this.householdId },
        operationId: 'harness.' + operation.toLowerCase().replace(' /', '.'),
        revalidate: () => this.runs.authenticate(token) !== null,
      }, () => entry.run(scope, input));
    } catch (error) {
      if (error.accessDecision?.effect === 'deny') return bad('forbidden', 403);
      if (error.code === 'invalid_state') return { status: 422, body: { code: 'invalid_state', reason: error.message } };
      throw error;
    }
  }

  #time() {
    return { now: this.clock.now().toISOString(), epoch: this.clock.epoch(), frozen: this.clock.isFrozen(), realNow: new Date(this.runs.realNow()).toISOString() };
  }

  async #moveClock({ op, to, by }) {
    let report = null;
    try {
      if (op === 'freeze') this.clock.freeze(to ?? this.clock.epoch());
      else if (op === 'resume') this.clock.resume();
      else if (op === 'set') this.clock.set(to);
      else if (op === 'advance') report = await this.clock.advance(by);
      else return bad('invalid_clock');
    } catch (error) {
      return { status: 400, body: { code: 'invalid_clock', reason: error.message } };
    }
    return ok({ ...this.#time(), ...(report && { report }) });
  }

  async #readState({ machine, id }) {
    if (!Object.hasOwn(this.states, machine)) return bad('unknown_machine', 404);
    return found(await this.states[machine].read(id));
  }

  /** The domain's own rules check a state first. `raw: true` skips them, to plant broken data on purpose. */
  async #writeState({ machine, id, value, raw = false }) {
    if (!Object.hasOwn(this.states, machine)) return bad('unknown_machine', 404);
    if (typeof raw !== 'boolean') return bad('invalid_flag');
    const target = this.states[machine];
    if (!raw && !target.check) return bad('raw_only', 422);
    if (raw && target.raw === false) return bad('no_raw_form', 422);
    if (raw) await target.write(id, value);
    else {
      try {
        await target.check(id, value);
        await target.write(id, value);
      } catch (error) {
        throw Object.assign(new Error(error.message), { code: 'invalid_state' });
      }
    }
    return ok({ machine, id, raw });
  }

  async #injectInput({ kind, ...input }) {
    if (!Object.hasOwn(this.inject, kind)) return bad('unknown_kind', 404);
    return ok({ result: await this.inject[kind](input) ?? null });
  }

  #assume(scope, input) {
    if (input.elevate !== undefined && !Array.isArray(input.elevate)) return bad('invalid_roles');
    const persona = this.runs.assume(scope, input);
    return persona ? ok({ personId: persona.member.personId, token: this.issueToken(persona), expiresAt: persona.session.expiresAt })
      : bad('persona_unavailable', 403);
  }
}

const found = value => (value === null || value === undefined ? bad('not_found', 404) : ok(value));
