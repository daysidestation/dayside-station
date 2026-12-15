/**
 * Port: the op-id journal (O9). Append-only. Every command an op applies is
 * recorded twice, by `(opId, index)`: first `pending` (written before any
 * save, with the command as it will be applied and the fragment it will
 * leave), then `applied` (with its inverse and the aggregate's new version).
 * An op whose records are all applied is done, and a repeated op id replays
 * it without writing; an op with a pending record was interrupted and is
 * resumed from its records (`unfinished`). An op refused while it was being
 * finished has its unfinished commands recorded `failed` (with the refusal
 * as `error`): it is ended, never resumed again.
 *
 * Record: `{opId, index, aggregate ('series' | an occurrence id), state,
 *   command, inverse, fragment {key, value}, expectedVersion, resultingVersion?, result}`.
 *
 * How long op ids are kept is the adapter's (OP_ID_RETENTION_DAYS).
 *
 * @typedef {Object} IJournal
 * @property {(opId: string) => Promise<object[]>} find  every record of the op, in the order appended
 * @property {(record: object) => Promise<void>} append
 * @property {(opId: string) => Promise<object[]>} inverseOf  the applied records' inverses, last command first
 * @property {() => Promise<string[]>} unfinished  op ids whose latest record for some command is pending (never one ended failed)
 */

/** Whether `value` implements IJournal. */
export function isJournal(value) {
  return ['find', 'append', 'inverseOf', 'unfinished'].every((name) => typeof value?.[name] === 'function');
}
