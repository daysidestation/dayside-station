import { describe, expect, it, vi } from 'vitest';
import { projectAccessHistory } from './AccessHistory.mjs';

const person = (id, accountId = 'private-' + id) => ({ householdId: 'sample', personId: id, accountId, active: true });
const revision = (number, details = {}) => ({
  householdId: 'sample', revision: number, roles: [], groups: [], assignments: [], grants: [], ...details,
});
const change = (number, details = {}) => ({
  receipt: 'revision-' + number, at: number, oldRevision: number - 1, newRevision: number,
  subjects: [], actions: [], scopes: [], realActor: 'private-publisher', ...details,
});
const reader = { id: 'reader', name: 'Reader', direct: [], parents: [], patterns: ['books.*'] };
const screen = { id: 'screen-a', name: 'Screen A' };
const ref = (kind, id, label) => ({ kind, id, label });
const roleRef = ref('role', 'reader', 'Reader');
const pat = ref('person', 'pat', 'Pat');
const lee = ref('person', 'lee', 'Lee');
const screenRef = ref('screen', 'screen-a', 'Screen A');
const project = (policy, extra = {}) => projectAccessHistory({
  policy, screens: [screen], members: [person('pat'), person('lee')],
  personName: id => ({ pat: 'Pat', lee: 'Lee' })[id],
  authorizations: [], membership: [], ...extra,
});

describe('household access history', () => {
  it('keeps the legacy audit reader within the original 50 receipts and excludes malformed fields', () => {
    const entries = Array.from({ length: 51 }, (_, i) => ({ receipt: 'receipt-' + i, at: 100 - i, revision: 0 }));
    const rows = project(revision(0), { authorizations: entries });
    expect(rows.map(row => row.receipt)).toEqual(entries.slice(0, 50).map(entry => entry.receipt));
    const invalid = { secret: 'private-value' };
    expect(project(revision(0), { authorizations: [
      { ...entries[0], receipt: invalid }, { ...entries[1], at: invalid }, { ...entries[2], revision: invalid },
    ] })).toEqual([]);
  });

  it('names a role at the revision where it changed, including rename, pattern edits and deletion', () => {
    const second = { ...reader, name: 'Librarian' };
    const rows = project(revision(4, { changes: [change(4), change(3), change(2), change(1)], recovery: [
      revision(3, { roles: [{ ...second, patterns: ['media.*'] }] }), revision(2, { roles: [second] }),
      revision(1, { roles: [reader] }), revision(0),
    ] }));
    expect(rows.map(row => row.entities)).toEqual([
      [ref('role', 'reader', 'Librarian')], [ref('role', 'reader', 'Librarian')], [ref('role', 'reader', 'Librarian')], [roleRef],
    ]);
    for (const row of rows) expect(row.sentence).toContain(row.entities[0].label + ' (reader)');
  });

  it('resolves local accounts and actual screens, drops opaque subjects and deduplicates receipts and snapshots', () => {
    const rows = project(revision(2, {
      roles: [reader], changes: [change(2, {
        subjects: [{ kind: 'person', id: 'pat' }, { kind: 'account', id: 'private-pat' }, { kind: 'account', id: 'private-outside' },
          { kind: 'service', id: 'private-service' }, { kind: 'device', id: 'private-phone' }],
        scopes: [{ resource: { type: 'device', id: 'screen-a', credentialId: 'private-key' } }],
      })],
      recovery: [revision(1, { roles: [reader] })],
      assignments: [
        { id: 'one', roleId: 'reader', subject: { kind: 'device', id: 'screen-a' }, credentialId: 'private-key' },
        { id: 'two', roleId: 'reader', subject: { kind: 'account', id: 'private-lee' } },
      ],
    }));
    expect(rows[0].entities).toHaveLength(4);
    expect(rows[0].entities).toEqual(expect.arrayContaining([roleRef, screenRef, pat, lee]));
    expect(rows[0].sentence).toContain('Screen A (screen-a)');
    expect(JSON.stringify(rows)).not.toMatch(/private-|credentialId|recovery|scopes|subjects/);
  });

  it('records only members added to or removed from a group, plus the role it holds', () => {
    const assignment = { id: 'a', roleId: 'reader', subject: { kind: 'group', id: 'helpers' } };
    const held = ids => ({
      roles: [reader], groups: [{ id: 'helpers', personIds: ids }],
      assignments: [{ ...assignment, subjectMembers: ids.map(personId => ({ personId, accountId: 'private-' + personId })) }],
    });
    const before = revision(1, held(['pat']));
    const rows = project(revision(2, { ...held(['pat', 'lee']), recovery: [before],
      changes: [change(2, { subjects: [{ kind: 'person', id: 'lee' }] })] }));
    expect(rows[0].entities).toEqual([lee, ref('group', 'helpers', 'Household group'), roleRef]);
  });

  it('keeps the recorded person if an account changed hands and hides external assignments', () => {
    const assignment = (id, subjectPersonId, more = {}) => ({ id, roleId: 'reader',
      subject: { kind: 'account', id }, subjectPersonId, ...more });
    const assignments = [
      assignment('private-lee', 'pat'), assignment('private-external', 'external-person', { subjectHomeId: 'other' }),
    ];
    const result = project(revision(2, { roles: [reader], assignments, recovery: [revision(1, { roles: [reader] })],
      changes: [change(2, { subjects: assignments.map(row => row.subject) })] }),
    { members: [person('pat', 'new-account'), person('lee'), person('different', 'private-external')] });
    expect(result[0].entities).toHaveLength(2);
    expect(result[0].entities).toEqual(expect.arrayContaining([pat, roleRef]));
    expect(JSON.stringify(result)).not.toMatch(/different|private-|external-person|new-account|lee/);
  });

  it('uses only the changed assignment when an older pin on the same account still exists', () => {
    const subject = { kind: 'account', id: 'private-lee' };
    const old = { id: 'old', roleId: 'reader', subject, subjectPersonId: 'pat' };
    const added = { id: 'added', roleId: 'reader', subject, subjectPersonId: 'lee' };
    const [row] = project(revision(2, { roles: [reader], assignments: [old, added],
      changes: [change(2, { subjects: [subject] })],
      recovery: [revision(1, { roles: [reader], assignments: [old] })],
    }));
    expect(row.entities).toHaveLength(2);
    expect(row.entities).toEqual(expect.arrayContaining([lee, roleRef]));
    expect(row.sentence).not.toContain('Pat');
  });

  it('keeps an unchanged assignment’s historical pin when its role changes', () => {
    const local = { id: 'one', roleId: 'reader', subject: { kind: 'account', id: 'private-lee' }, subjectPersonId: 'pat' };
    const foreign = { id: 'two', roleId: 'reader', subject: { kind: 'account', id: 'private-external' },
      subjectHomeId: 'elsewhere', subjectPersonId: 'external' };
    const assignments = [local, foreign];
    const [row] = project(revision(2, { roles: [reader], assignments,
      changes: [change(2, { subjects: [local.subject, foreign.subject] })],
      recovery: [revision(1, { roles: [{ ...reader, patterns: [] }], assignments })],
    }), { members: [person('pat'), person('lee'), person('other', 'private-external')] });
    expect(row.entities).toHaveLength(2);
    expect(row.entities).toEqual(expect.arrayContaining([pat, roleRef]));
  });

  it('leaves malformed nested data out of public receipts', () => {
    const [row] = project(revision(1, { changes: [change(1, {
      actions: ['books.read', { id: 'private-action' }, 'private/id'], note: { credentialId: 'private-note' },
    })] }));
    expect(row.actions).toEqual(['books.read']);
    expect(row).not.toHaveProperty('note');
  });

  it('ignores layout-only differences and never infers changes across a gap or another household', () => {
    const grantee = { kind: 'role', id: 'reader' };
    const grant = { id: 'g', grantee, action: 'books.read', effect: 'allow' };
    const rows = project(revision(5, { roles: [reader], changes: [change(5), change(3), change(1)],
      grants: [grant], recovery: [
        revision(4, { roles: [reader], grants: [{ effect: 'allow', action: 'books.read', id: 'g', grantee }] }),
        revision(2, { roles: [{ ...reader, name: 'Older' }] }), revision(0, { householdId: 'other', roles: [reader] }),
      ] }));
    expect(rows.map(row => row.entities)).toEqual([[], [], []]);
  });

  it('identifies both parties to a handover, only the subject of a place change, and keeps unsuccessful changes distinct', () => {
    const personName = vi.fn(id => ({ pat: 'Pat', lee: 'Lee' })[id]);
    const membership = { kind: 'membership', change: 'role', actor: 'pat', person: 'lee', from: 'member', to: 'admin' };
    const rows = project(revision(0), { personName, membership: [
      { ...membership, receipt: 'one', at: 2, failed: true },
      { ...membership, receipt: 'two', at: 4, change: 'handover', incomplete: true },
      { ...membership, receipt: 'three', at: 3 },
    ], authorizations: [{ receipt: 'legacy', at: 1, revision: 0, actor: 'private-account' }] });
    expect(rows.map(row => row.entities)).toEqual([[pat, lee], [lee], [lee], []]);
    expect(rows[0].sentence).toContain('did not finish');
    expect(rows[1].sentence).toBe('Pat (pat) made Lee (lee) an administrator.');
    expect(rows[2].sentence).toContain('Nothing changed');
    expect(rows[3]).not.toHaveProperty('actor');
    expect(personName).toHaveBeenCalledTimes(2);
  });

  it('keeps an uncertain handover uncertain even when the writer also marked it failed', () => {
    const [row] = project(revision(0), { membership: [
      { kind: 'membership', at: 1, receipt: 'correction', actor: 'pat', person: 'lee', change: 'handover',
        from: 'member', to: 'owner', failed: true, incomplete: true },
    ] });
    expect(row.sentence).toContain('did not finish');
    expect(row.sentence).not.toContain('Nothing changed');
  });

  it.each(['failed', 'incomplete'])('reports the intent before a %s handover as an attempt, never a success', flag => {
    const transfer = { kind: 'membership', change: 'handover', actor: 'pat', person: 'lee', from: 'member', to: 'owner' };
    const rows = project(revision(0), { membership: [
      { ...transfer, receipt: 'correction', at: 3, [flag]: true },
      { ...transfer, receipt: 'intent', at: 3 },
      { ...transfer, receipt: 'earlier', at: 1 },
    ] });
    expect(rows.map(row => row.receipt)).toEqual(['correction', 'intent', 'earlier']);
    expect(rows[0].sentence).toContain(flag === 'failed' ? 'failed' : 'did not finish');
    expect(rows[1].sentence).toContain('attempt');
    expect(rows[1].sentence).not.toContain('handed ownership');
    expect(rows[2].sentence).toContain('handed ownership');
  });
});
