import { denyRecording, isRecordingId } from './RecordingGrantStore.mjs';

// An operator keeps the same scope when the recording service is reopened in
// this process. A scope is only good for its own station and generation.
const authorizedScopes = new WeakMap();

/**
 * The workspace a take is filmed in. One generation is current at a time and
 * at most one take claims it. Advancing the generation retires every scope,
 * screen and presentation that was opened against the previous one.
 *
 * Storage is supplied by an adapter: `read()` returns the current state and
 * `exclusive(operation)` runs one transaction with `assertLocked`, `commit`,
 * `finishHandback` and `confirmCurrent`.
 */
export function createRecordingWorkspace({ storage, newId }) {
  function assertAuthorizedScope(scope) {
    const revalidate = authorizedScopes.get(scope);
    if (!revalidate) denyRecording('OPERATOR_REQUIRED');
    revalidate();
  }

  function assertInactive(state) {
    if (state.takeId !== null || state.pendingHandback) denyRecording('TAKE_ACTIVE');
  }

  function exclusive(scope, operation) {
    return storage.exclusive(guard => {
      function assertCurrent() {
        guard.assertLocked();
        assertAuthorizedScope(scope);
        const state = storage.read();
        if (state.instanceId !== scope.instanceId) denyRecording('OPERATOR_REQUIRED');
        if (state.generation !== scope.generation) denyRecording('STALE_GENERATION');
        return state;
      }
      return operation(assertCurrent(), assertCurrent, guard);
    });
  }

  return Object.freeze({
    assertAuthorizedScope,

    /** Only a signed-in operator with the admin permission receives a scope. */
    openScope(operator, { revalidate = () => {} } = {}) {
      if (operator?.authenticated !== true || operator.admin !== true) denyRecording('OPERATOR_REQUIRED');
      const { instanceId, generation } = storage.read();
      const scope = Object.freeze({ instanceId, generation });
      authorizedScopes.set(scope, revalidate);
      return scope;
    },

    /** Reset for the next take. This never reserves or releases equipment. */
    advanceGeneration(scope) {
      return exclusive(scope, (state, assertCurrent, guard) => {
        assertInactive(state);
        const generation = newId();
        assertCurrent();
        guard.commit({ ...state, generation });
        return { generation };
      });
    },

    withGeneration(scope, clientGeneration, operation) {
      if (clientGeneration !== scope.generation) denyRecording('STALE_GENERATION');
      return exclusive(scope, (_state, assertCurrent) => operation(Object.freeze({ assertCurrent })));
    },

    // The operation can wait for external readiness guards. Once it invokes
    // commit, final checks and both writes belong in one synchronous callback.
    prepareTake(scope, takeId, operation, { grantId } = {}) {
      if (!isRecordingId(takeId)) denyRecording('INVALID_RECORDING_SELECTION');
      return exclusive(scope, (state, assertCurrent, guard) => {
        assertInactive(state);
        return operation(commit => {
          assertInactive(assertCurrent());
          return commit(() => {
            guard.commit({ instanceId: state.instanceId, generation: state.generation, takeId,
              ...(grantId && { takeGrantId: grantId }) });
            return { generation: state.generation, takeId };
          });
        });
      });
    },

    withTakeHandback(scope, takeId, operation, { allowClosed = false, grantId } = {}) {
      return exclusive(scope, (_state, readCurrent, guard) => {
        const ownsTake = current => current.takeId === takeId
          && (current.takeGrantId === undefined || current.takeGrantId === grantId);
        function assertCurrent() {
          const current = readCurrent();
          if (!ownsTake(current) && !allowClosed) denyRecording('TAKE_UNAVAILABLE');
          return current;
        }
        assertCurrent();
        return operation({
          assertCurrent,
          closeTake() {
            const current = assertCurrent();
            if (current.pendingHandback) {
              if (current.pendingHandback.grantId === grantId && current.pendingHandback.takeId === takeId) {
                guard.finishHandback(current);
              }
            } else if (ownsTake(current)) {
              const idle = { ...current, takeId: null, takeGrantId: undefined };
              if (!grantId) return guard.commit(idle);
              const prepared = { ...idle, pendingHandback: { grantId, takeId } };
              guard.commit(prepared);
              guard.finishHandback(prepared);
            } else if (current.takeId === null) guard.confirmCurrent();
          },
        });
      });
    },
  });
}
