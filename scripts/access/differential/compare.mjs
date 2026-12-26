/**
 * The warning judge against the enforcing stack, request by request.
 *
 * `legacy` rows hold what today's checks answered and what the judge said afterwards:
 * `allow`, `refuse` or `unchecked` (it gave no verdict). `enforcing` rows hold what the
 * enforcing stack answered to the same request. __docs/reference/iam/warning-mode.md
 */
const KINDS = ['judge_lenient', 'judge_strict', 'unchecked', 'other'];
const refused = status => status === 401 || status === 403;

function kindOf({ status: legacyStatus, verdict }, { status }) {
  // A failure is neither a yes nor a no, in either run.
  if (status >= 500 || legacyStatus >= 500) return 'other';
  if (verdict === 'unchecked') return 'unchecked';
  if (verdict === 'refuse') return refused(status) ? null : status < 400 ? 'judge_strict' : 'other';
  if (verdict === 'allow') return status < 400 ? null : refused(status) ? 'judge_lenient' : 'other';
  throw new Error('Unknown verdict: ' + verdict);
}

function byId(rows, run) {
  const found = new Map();
  for (const row of rows) {
    if (found.has(row.id)) throw new Error(`${row.id} was sent twice in the ${run} run`);
    found.set(row.id, row);
  }
  return found;
}

function listed(known) {
  const entries = byId(known, 'known').values();
  for (const { id, kind, reason, ticket, enforcing } of entries) {
    if (!KINDS.includes(kind)) throw new Error(`${id}: unknown kind of difference`);
    if (typeof reason !== 'string' || !reason.trim()) throw new Error(`${id}: a known difference needs a reason`);
    // The judge promising what enforcement will refuse is the one that must not be forgotten.
    if (kind === 'judge_lenient' && !ticket) throw new Error(`${id}: a lenient judge needs a ticket`);
    if (enforcing !== undefined && !Number.isInteger(enforcing)) throw new Error(`${id}: enforcing is the status it answers`);
  }
  return byId(known, 'known');
}

export function compare({ legacy, enforcing, known = [] }) {
  const accepted = listed(known);
  const before = byId(legacy, 'legacy');
  const after = byId(enforcing, 'enforcing');
  for (const id of before.keys()) if (!after.has(id)) throw new Error(`${id} is missing from the enforcing run`);
  for (const id of after.keys()) if (!before.has(id)) throw new Error(`${id} is missing from the legacy run`);
  let agree = 0;
  const differences = [];
  for (const [id, row] of before) {
    const kind = kindOf(row, after.get(id));
    if (!kind) { agree += 1; continue; }
    // A listed difference is the one that was looked at: the same kind, and the same enforcing answer when the entry names it.
    const entry = accepted.get(id);
    differences.push({ id, kind, legacyStatus: row.status, verdict: row.verdict, reason: row.reason ?? null,
      enforcingStatus: after.get(id).status,
      known: entry?.kind === kind && (entry.enforcing === undefined || entry.enforcing === after.get(id).status) });
  }
  return { agree, differences };
}

/** 0 only when every difference is listed. */
export const exitCode = ({ differences }) => differences.every(row => row.known) ? 0 : 1;

/** Listed ids that agree now, or were not sent. They should leave the list. */
export const unusedKnown = ({ differences }, known) => known.map(row => row.id)
  .filter(id => !differences.some(row => row.id === id && row.known));
