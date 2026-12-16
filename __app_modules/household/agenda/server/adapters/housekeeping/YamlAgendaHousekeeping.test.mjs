import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, readFileSync, readdirSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlAgendaHousekeeping } from './YamlAgendaHousekeeping.mjs';
import { RIG_ITEM_TYPE_FILES } from './stepRig.mjs';
import { ARCHIVE_RETENTION_DAYS } from '../../domain/agendaPolicy.mjs';

let home;
let root;
const logs = [];
const logger = { info: (...a) => logs.push(['info', ...a]), error: (...a) => logs.push(['error', ...a]), warn() {} };
const write = (rel, text) => { mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); writeFileSync(path.join(root, rel), text); };
const ledger = () => yaml.load(readFileSync(path.join(root, '_housekeeping.yml'), 'utf8'));
const runner = (steps, extra = {}) => new YamlAgendaHousekeeping({ agendasDir: () => path.join(home, 'agendas'), householdDir: () => home, steps, logger, itemTypeFiles: RIG_ITEM_TYPE_FILES, ...extra });
const removeStep = (id, rel) => ({ id, describe: 'test', run: (ctx) => ({ outcome: ctx.remove(rel) ? 'done' : 'noop' }) });

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'agenda-housekeeping-'));
  root = path.join(home, 'agendas');
  mkdirSync(root);
  logs.length = 0;
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('YamlAgendaHousekeeping', () => {
  it('completed: true only for a step recorded in the ledger; a failed step is not', async () => {
    const failing = { id: '2030-01-06-fails', describe: 'test', run: () => { throw Object.assign(new Error('bad'), { code: 'invalid_document' }); } };
    const passing = { id: '2030-01-06-passes', describe: 'test', run: () => ({ outcome: 'noop' }) };
    const housekeeping = runner([failing, passing]);
    expect(await housekeeping.completed({ householdId: 'h', stepId: '2030-01-06-passes' })).toBe(false);
    await housekeeping.runPending({ householdId: 'h' });
    expect(await housekeeping.completed({ householdId: 'h', stepId: '2030-01-06-passes' })).toBe(true);
    expect(await housekeeping.completed({ householdId: 'h', stepId: '2030-01-06-fails' })).toBe(false);
  });

  it('archives, verifies, then deletes', async () => {
    write('junk/a.yml', 'a: 1\n');
    write('junk/deep/b.yml', 'b: 22\n');
    const { ran } = await runner([removeStep('2030-01-06-remove-junk', 'junk')]).runPending({ householdId: 'h' });
    expect(ran).toEqual([{ stepId: '2030-01-06-remove-junk', outcome: 'done', archived: ['junk'], deleted: ['junk'], rewritten: [], written: [] }]);
    expect(existsSync(path.join(root, 'junk'))).toBe(false);
    expect(readFileSync(path.join(root, '_archive/2030-01-06-remove-junk/junk/deep/b.yml'), 'utf8')).toBe('b: 22\n');
    expect(ledger().steps['2030-01-06-remove-junk']).toMatchObject({ outcome: 'done', counts: { archived: 1, deleted: 1, rewritten: 0 } });
    expect(logs).toContainEqual(['info', 'agenda.housekeeping.step', { stepId: '2030-01-06-remove-junk', action: 'delete', path: 'junk', bytes: 11 }]);
    expect(logs).toContainEqual(['info', 'agenda.housekeeping.step', { stepId: '2030-01-06-remove-junk', outcome: 'done', archived: 1, deleted: 1, rewritten: 0 }]);
  });

  it('never deletes when the archive copy differs', async () => {
    write('junk/a.yml', 'a: 1\n');
    write('junk/b.yml', 'b: 2\n');
    const copyDirectory = (source, destination) => { cpSync(source, destination, { recursive: true }); rmSync(path.join(destination, 'b.yml')); return true; };
    const { ran } = await runner([removeStep('2030-01-06-remove-junk', 'junk')], { io: { copyDirectory } }).runPending({ householdId: 'h' });
    expect(ran[0]).toMatchObject({ outcome: 'failed', code: 'archive_mismatch' });
    expect(existsSync(path.join(root, 'junk/b.yml'))).toBe(true);
    expect(logs.some(([level, event]) => level === 'error' && event === 'agenda.housekeeping.archive_mismatch')).toBe(true);
    expect(existsSync(path.join(root, '_housekeeping.yml'))).toBe(false);
  });

  it('a completed step never runs again', async () => {
    let runs = 0;
    const step = { id: '2030-01-06-count', describe: 'test', run: () => { runs += 1; return { outcome: 'noop' }; } };
    await runner([step]).runPending({ householdId: 'h' });
    const second = await runner([step]).runPending({ householdId: 'h' });
    expect(runs).toBe(1);
    expect(second.ran).toEqual([]);
    expect(ledger().steps['2030-01-06-count'].outcome).toBe('noop');
  });

  it('a step re-run after a crash finishes the rest', async () => {
    write('junk/one/a.yml', 'a: 1\n');
    write('junk/two/b.yml', 'b: 2\n');
    let crash = true;
    const step = {
      id: '2030-01-06-remove-junk', describe: 'test',
      run(ctx) {
        for (const entry of ctx.list('junk')) {
          ctx.remove(`junk/${entry.name}`);
          if (crash) { crash = false; throw new Error('power cut'); }
        }
        return { outcome: 'done' };
      },
    };
    const first = await runner([step]).runPending({ householdId: 'h' });
    expect(first.ran[0].outcome).toBe('failed');
    expect(readdirSync(path.join(root, 'junk'))).toHaveLength(1);
    const second = await runner([step]).runPending({ householdId: 'h' });
    expect(second.ran[0].outcome).toBe('done');
    expect(readdirSync(path.join(root, 'junk'))).toEqual([]);
    expect(readdirSync(path.join(root, '_archive/2030-01-06-remove-junk/junk')).sort()).toEqual(['one', 'two']);
  });

  it('a crash after the archive and before the delete resumes from the archive it made', async () => {
    write('junk/a.yml', 'a: 1\n');
    cpSync(path.join(root, 'junk'), path.join(root, '_archive/2030-01-06-remove-junk/junk'), { recursive: true });
    const { ran } = await runner([removeStep('2030-01-06-remove-junk', 'junk')]).runPending({ householdId: 'h' });
    expect(ran[0].outcome).toBe('done');
    expect(existsSync(path.join(root, 'junk'))).toBe(false);
  });

  it('a crash part-way through deleting a folder resumes against the archive it already made', async () => {
    write('junk/a.yml', 'a: 1\n');
    write('junk/deep/b.yml', 'b: 22\n');
    cpSync(path.join(root, 'junk'), path.join(root, '_archive/2030-01-06-remove-junk/junk'), { recursive: true });
    rmSync(path.join(root, 'junk/deep'), { recursive: true });
    const { ran } = await runner([removeStep('2030-01-06-remove-junk', 'junk')]).runPending({ householdId: 'h' });
    expect(ran[0]).toMatchObject({ outcome: 'done', deleted: ['junk'] });
    expect(existsSync(path.join(root, 'junk'))).toBe(false);
    expect(readFileSync(path.join(root, '_archive/2030-01-06-remove-junk/junk/deep/b.yml'), 'utf8')).toBe('b: 22\n');
  });

  it('an existing archive that lacks a remaining file, or holds it at another size, deletes nothing', async () => {
    write('junk/a.yml', 'a: 1\n');
    write('_archive/2030-01-06-remove-junk/junk/other.yml', 'x: 1\n');
    const missing = await runner([removeStep('2030-01-06-remove-junk', 'junk')]).runPending({ householdId: 'h' });
    expect(missing.ran[0]).toMatchObject({ outcome: 'failed', code: 'archive_mismatch' });
    write('_archive/2030-01-06-remove-junk/junk/a.yml', 'a: 12345\n');
    const resized = await runner([removeStep('2030-01-06-remove-junk', 'junk')]).runPending({ householdId: 'h' });
    expect(resized.ran[0]).toMatchObject({ outcome: 'failed', code: 'archive_mismatch' });
    expect(readFileSync(path.join(root, 'junk/a.yml'), 'utf8')).toBe('a: 1\n');
  });

  it('refuses a path that escapes agendas/', async () => {
    writeFileSync(path.join(home, 'outside.yml'), 'keep: true\n');
    for (const rel of ['../outside.yml', '/etc/passwd', 'a/../../outside.yml', '_archive', '_housekeeping.yml', '']) {
      const { ran } = await runner([removeStep('2030-01-06-escape', rel)]).runPending({ householdId: 'h' });
      expect(ran[0], rel).toMatchObject({ outcome: 'failed', code: 'path_refused' });
    }
    expect(existsSync(path.join(home, 'outside.yml'))).toBe(true);
  });

  it(`deletes archive folders older than ARCHIVE_RETENTION_DAYS (${ARCHIVE_RETENTION_DAYS}), using the injected clock`, async () => {
    write('junk/a.yml', 'a: 1\n');
    let now = new Date('2030-01-06T12:00:00Z');
    const clock = () => now;
    const step = removeStep('2030-01-06-remove-junk', 'junk');
    await runner([step], { clock }).runPending({ householdId: 'h' });
    const archive = path.join(root, '_archive/2030-01-06-remove-junk');
    expect(existsSync(archive)).toBe(true);
    now = new Date(Date.parse('2030-01-06T12:00:00Z') + ARCHIVE_RETENTION_DAYS * 86400000);
    expect((await runner([step], { clock }).runPending({ householdId: 'h' })).expired).toEqual([]);
    now = new Date(now.getTime() + 60000);
    expect((await runner([step], { clock }).runPending({ householdId: 'h' })).expired).toEqual(['2030-01-06-remove-junk']);
    expect(existsSync(archive)).toBe(false);
    expect(ledger().expired['2030-01-06-remove-junk']).toBeTruthy();
  });

  it('never expires an archive that no completed step dates', async () => {
    write('_archive/2030-01-06-unknown/a.yml', 'a: 1\n');
    const { expired } = await runner([], { clock: () => new Date('2040-01-01T00:00:00Z') }).runPending({ householdId: 'h' });
    expect(expired).toEqual([]);
    expect(existsSync(path.join(root, '_archive/2030-01-06-unknown'))).toBe(true);
  });

  it('rewrites a YAML file only after archiving it, and not at all when nothing changes', async () => {
    write('config.yml', 'enabled: true\nextra: 1\n');
    const same = { id: '2030-01-06-same', describe: 'test', run: (ctx) => ({ outcome: ctx.rewriteYaml('config.yml', (d) => d) ? 'done' : 'noop' }) };
    const drop = { id: '2030-01-06-drop', describe: 'test', run: (ctx) => ({ outcome: ctx.rewriteYaml('config.yml', ({ extra, ...rest }) => rest) ? 'done' : 'noop' }) };
    const { ran } = await runner([same, drop]).runPending({ householdId: 'h' });
    expect(ran.map((r) => r.outcome)).toEqual(['noop', 'done']);
    expect(readFileSync(path.join(root, 'config.yml'), 'utf8')).toBe('enabled: true\n');
    expect(readFileSync(path.join(root, '_archive/2030-01-06-drop/config.yml'), 'utf8')).toBe('enabled: true\nextra: 1\n');
  });

  it('a crash after archiving and before the rewrite, then an edit, re-archives the live file on the re-run and finishes', async () => {
    const drop = { id: '2030-01-06-drop', describe: 'test', run: (ctx) => ({ outcome: ctx.rewriteYaml('config.yml', ({ extra, ...rest }) => rest) ? 'done' : 'noop' }) };
    // The earlier run archived an older shape of the file, then stopped; the file was edited since.
    write('_archive/2030-01-06-drop/config.yml', 'enabled: false\nextra: 1\n');
    write('config.yml', 'enabled: true\nextra: 1\nmore: 22\n');
    const { ran } = await runner([drop]).runPending({ householdId: 'h' });
    expect(ran[0]).toMatchObject({ outcome: 'done', archived: ['config.yml'], rewritten: ['config.yml'] });
    // The earlier archive is never replaced: the live file is archived beside it.
    expect(readFileSync(path.join(root, '_archive/2030-01-06-drop/config.yml'), 'utf8')).toBe('enabled: false\nextra: 1\n');
    expect(readFileSync(path.join(root, '_archive/2030-01-06-drop/config.yml.1'), 'utf8')).toBe('enabled: true\nextra: 1\nmore: 22\n');
    expect(yaml.load(readFileSync(path.join(root, 'config.yml'), 'utf8'))).toEqual({ enabled: true, more: 22 });
    expect(logs).toContainEqual(['info', 'agenda.housekeeping.step', { stepId: '2030-01-06-drop', action: 'rearchive', path: 'config.yml', bytes: 32 }]);
    expect(readdirSync(path.join(root, '_archive/2030-01-06-drop')).sort()).toEqual(['config.yml', 'config.yml.1']);
  });

  it('each further re-archive takes the next number and keeps every earlier archive', async () => {
    const drop = { id: '2030-01-06-drop', describe: 'test', run: (ctx) => ({ outcome: ctx.rewriteYaml('config.yml', ({ extra, ...rest }) => rest) ? 'done' : 'noop' }) };
    write('_archive/2030-01-06-drop/config.yml', 'enabled: false\nextra: 1\n');
    write('_archive/2030-01-06-drop/config.yml.1', 'enabled: true\nextra: 1\n');
    write('config.yml', 'enabled: true\nextra: 2\n');
    const { ran } = await runner([drop]).runPending({ householdId: 'h' });
    expect(ran[0]).toMatchObject({ outcome: 'done', rewritten: ['config.yml'] });
    const dir = path.join(root, '_archive/2030-01-06-drop');
    expect(readdirSync(dir).sort()).toEqual(['config.yml', 'config.yml.1', 'config.yml.2']);
    expect(readFileSync(path.join(dir, 'config.yml'), 'utf8')).toBe('enabled: false\nextra: 1\n');
    expect(readFileSync(path.join(dir, 'config.yml.1'), 'utf8')).toBe('enabled: true\nextra: 1\n');
    expect(readFileSync(path.join(dir, 'config.yml.2'), 'utf8')).toBe('enabled: true\nextra: 2\n');
  });

  it('a crash during a rewrite that followed a re-archive accepts the newest archive', async () => {
    const drop = { id: '2030-01-06-drop', describe: 'test', run: (ctx) => ({ outcome: ctx.rewriteYaml('config.yml', ({ extra, ...rest }) => rest) ? 'done' : 'noop' }) };
    write('_archive/2030-01-06-drop/config.yml', 'enabled: false\nextra: 1\n');
    write('_archive/2030-01-06-drop/config.yml.1', 'enabled: true\nextra: 1\n');
    write('config.yml', 'enabled: true\nextra: 1\n');
    const { ran } = await runner([drop]).runPending({ householdId: 'h' });
    expect(ran[0]).toMatchObject({ outcome: 'done', rewritten: ['config.yml'] });
    expect(readdirSync(path.join(root, '_archive/2030-01-06-drop')).sort()).toEqual(['config.yml', 'config.yml.1']);
    expect(logs.some(([, , data]) => data?.action === 'rearchive')).toBe(false);
  });

  it('a crash during the rewrite (the live file still matches the archive) accepts the archive and finishes', async () => {
    const drop = { id: '2030-01-06-drop', describe: 'test', run: (ctx) => ({ outcome: ctx.rewriteYaml('config.yml', ({ extra, ...rest }) => rest) ? 'done' : 'noop' }) };
    write('_archive/2030-01-06-drop/config.yml', 'enabled: true\nextra: 1\n');
    write('config.yml', 'enabled: true\nextra: 1\n');
    const { ran } = await runner([drop]).runPending({ householdId: 'h' });
    expect(ran[0]).toMatchObject({ outcome: 'done', rewritten: ['config.yml'] });
    expect(readFileSync(path.join(root, 'config.yml'), 'utf8')).toBe('enabled: true\n');
    expect(logs.some(([, , data]) => data?.action === 'rearchive')).toBe(false);
  });

  it('never rewrites over a re-archive that does not verify', async () => {
    const drop = { id: '2030-01-06-drop', describe: 'test', run: (ctx) => ({ outcome: ctx.rewriteYaml('config.yml', ({ extra, ...rest }) => rest) ? 'done' : 'noop' }) };
    write('_archive/2030-01-06-drop/config.yml', 'enabled: false\nextra: 1\n');
    write('config.yml', 'enabled: true\nextra: 1\n');
    const copyFile = (source, destination) => { writeFileSync(destination, 'enabled: true\nextra: 9\n'); return true; };
    const { ran } = await runner([drop], { io: { copyFile } }).runPending({ householdId: 'h' });
    expect(ran[0]).toMatchObject({ outcome: 'failed', code: 'archive_mismatch' });
    expect(readFileSync(path.join(root, 'config.yml'), 'utf8')).toBe('enabled: true\nextra: 1\n');
    expect(readFileSync(path.join(root, '_archive/2030-01-06-drop/config.yml'), 'utf8')).toBe('enabled: false\nextra: 1\n');
    expect(readdirSync(path.join(root, '_archive/2030-01-06-drop'))).toEqual(['config.yml']);
  });

  it('lets a step touch household files only at item-type-a/definitions/<id>/rules.yml, archived under the step', async () => {
    const definition = path.join(home, 'item-type-a/definitions/game-a/rules.yml');
    mkdirSync(path.dirname(definition), { recursive: true });
    writeFileSync(definition, 'rounds: 2\nnamed: [a]\n');
    writeFileSync(path.join(home, 'item-type-a/definitions/game-a/content.yml'), 'x: 1\n');
    const refused = [];
    const step = {
      id: '2030-01-06-definitions', describe: 'test',
      run: (ctx) => {
        const files = ctx.householdFiles;
        expect(files.definitionPaths()).toEqual(['item-type-a/definitions/game-a/rules.yml']);
        for (const rel of ['item-type-a/definitions/game-a/content.yml', 'item-type-a/definitions/../agendas/x/rules.yml', 'item-type-a/rules.yml', '/etc/rules.yml', 'household.yml']) {
          try { files.readYaml(rel); } catch (error) { refused.push(error.code); }
        }
        files.rewriteYaml('item-type-a/definitions/game-a/rules.yml', ({ named, ...rest }) => rest);
        return { outcome: 'done' };
      },
    };
    const { ran } = await runner([step]).runPending({ householdId: 'h' });
    expect(refused).toEqual(Array(5).fill('path_refused'));
    expect(ran[0]).toMatchObject({ outcome: 'done', rewritten: ['item-type-a/definitions/game-a/rules.yml'], archived: ['item-type-a/definitions/game-a/rules.yml'] });
    expect(readFileSync(definition, 'utf8')).toBe('rounds: 2\n');
    expect(readFileSync(path.join(root, '_archive/2030-01-06-definitions/item-type-a/definitions/game-a/rules.yml'), 'utf8')).toBe('rounds: 2\nnamed: [a]\n');
  });

  it('touches no household file and lists none when no item type layout is handed in', async () => {
    const definition = path.join(home, 'item-type-a/definitions/game-a/rules.yml');
    mkdirSync(path.dirname(definition), { recursive: true });
    writeFileSync(definition, 'rounds: 2\n');
    const seen = [];
    const step = {
      id: '2030-01-06-no-layout', describe: 'test',
      run: (ctx) => {
        const files = ctx.householdFiles;
        seen.push(files.definitionPaths(), files.manifestPaths());
        try { files.readYaml('item-type-a/definitions/game-a/rules.yml'); } catch (error) { seen.push(error.code); }
        return { outcome: 'noop' };
      },
    };
    await runner([step], { itemTypeFiles: null }).runPending({ householdId: 'h' });
    expect(seen).toEqual([[], [], 'path_refused']);
  });

  it('refuses a layout that is not an IItemTypeFiles', () => {
    expect(() => runner([], { itemTypeFiles: { definitions: { folder: 'x' } } })).toThrow(/IItemTypeFiles/);
  });

  it('removes key paths from a definition file and keeps its comments, archiving first', async () => {
    const definition = path.join(home, 'item-type-a/definitions/game-a/rules.yml');
    mkdirSync(path.dirname(definition), { recursive: true });
    const original = '# header comment\nrounds: 2 # inline\nnamed:\n  # who\n  a: [x]\n  b: [y]\nkept:\n  c: 1\n';
    writeFileSync(definition, original);
    const outcomes = [];
    const step = {
      id: '2030-01-06-remove-paths', describe: 'test',
      run: (ctx) => {
        const files = ctx.householdFiles;
        outcomes.push(files.removeYamlPaths('item-type-a/definitions/game-a/rules.yml', [['named', 'a'], ['named', 'b'], ['kept', 'missing']]));
        outcomes.push(files.removeYamlPaths('item-type-a/definitions/game-a/rules.yml', [['named', 'a']]));
        try { files.removeYamlPaths('item-type-a/rules.yml', [['x']]); } catch (error) { outcomes.push(error.code); }
        return { outcome: 'done' };
      },
    };
    const { ran } = await runner([step]).runPending({ householdId: 'h' });
    expect(outcomes).toEqual([{ rewritten: 'item-type-a/definitions/game-a/rules.yml' }, null, 'path_refused']);
    expect(ran[0]).toMatchObject({ rewritten: ['item-type-a/definitions/game-a/rules.yml'], archived: ['item-type-a/definitions/game-a/rules.yml'] });
    const after = readFileSync(definition, 'utf8');
    expect(after).toContain('# header comment');
    expect(after).toContain('rounds: 2 # inline');
    expect(after).not.toContain('named');
    expect(after).toContain('kept:\n  c: 1');
    expect(readFileSync(path.join(root, '_archive/2030-01-06-remove-paths/item-type-a/definitions/game-a/rules.yml'), 'utf8')).toBe(original);
  });

  it('removing every key of a map cuts the map\'s lines byte for byte, with no rewrite of the rest', async () => {
    const definition = path.join(home, 'item-type-a/definitions/game-a/rules.yml');
    mkdirSync(path.dirname(definition), { recursive: true });
    // Odd spacing that a document rewrite would normalise: only a pure line cut keeps it.
    writeFileSync(definition, 'rounds:   2    # aligned\nnamed:\n  # who\n  a:   [x]\n  b:\n    - y\nkept:\n    c:    1\n');
    const step = { id: '2030-01-06-overlap', describe: 'test', run: (ctx) => { ctx.householdFiles.removeYamlPaths('item-type-a/definitions/game-a/rules.yml', [['named', 'a'], ['named', 'b']]); return { outcome: 'done' }; } };
    await runner([step]).runPending({ householdId: 'h' });
    expect(readFileSync(definition, 'utf8')).toBe('rounds:   2    # aligned\nkept:\n    c:    1\n');
  });

  it('refuses to remove paths from a malformed definition file and leaves it as it was', async () => {
    const definition = path.join(home, 'item-type-a/definitions/game-a/rules.yml');
    mkdirSync(path.dirname(definition), { recursive: true });
    writeFileSync(definition, 'named: [a\n');
    const step = { id: '2030-01-06-malformed', describe: 'test', run: (ctx) => { ctx.householdFiles.removeYamlPaths('item-type-a/definitions/game-a/rules.yml', [['named']]); return { outcome: 'done' }; } };
    await runner([step]).runPending({ householdId: 'h' });
    expect(readFileSync(definition, 'utf8')).toBe('named: [a\n');
    expect(existsSync(path.join(root, '_archive/2030-01-06-malformed'))).toBe(false);
  });

  it('hands a step its household and no legacy store', async () => {
    let seen;
    const step = { id: '2030-01-06-context', describe: 'test', run: (ctx) => { seen = ctx; return { outcome: 'noop' }; } };
    await runner([step]).runPending({ householdId: 'h' });
    expect(seen.householdId).toBe('h');
    for (const gone of ['programs', 'occurrences', 'people', 'facts']) expect(seen, gone).not.toHaveProperty(gone);
  });

  describe('a ledger entry whose step code is gone', () => {
    const GONE = '2030-01-01-deleted-step';
    const seedLedger = (steps) => write('_housekeeping.yml', yaml.dump({ schema: 'agenda-housekeeping/v1', steps, expired: {} }));

    it('is done and gone: kept as written, never run or reported, and the steps after it still run', async () => {
      const entry = { at: '2030-01-01T00:00:00.000Z', outcome: 'done', counts: { archived: 1, deleted: 1, rewritten: 0 } };
      seedLedger({ [GONE]: entry });
      write('junk/a.yml', 'a: 1\n');
      const warnings = [];
      const housekeeping = new YamlAgendaHousekeeping({
        agendasDir: () => path.join(home, 'agendas'), householdDir: () => home, steps: [removeStep('2030-01-06-remove-junk', 'junk')],
        logger: { ...logger, warn: (...a) => warnings.push(a) },
      });
      const { ran } = await housekeeping.runPending({ householdId: 'h' });
      expect(ran.map((result) => [result.stepId, result.outcome])).toEqual([['2030-01-06-remove-junk', 'done']]);
      expect(ledger().steps[GONE]).toEqual(entry);
      expect(await housekeeping.completed({ householdId: 'h', stepId: GONE })).toBe(true);
      expect(logs.filter(([level]) => level === 'error')).toEqual([]);
      expect(warnings).toEqual([]);
      expect((await housekeeping.runPending({ householdId: 'h' })).ran).toEqual([]);
      expect(ledger().steps[GONE]).toEqual(entry);
    });

    it('a noop entry is kept the same way, and a later step may still ask whether it completed', async () => {
      seedLedger({ [GONE]: { at: '2030-01-01T00:00:00.000Z', outcome: 'noop', counts: { archived: 0, deleted: 0, rewritten: 0 } } });
      let asked;
      const step = { id: '2030-01-06-asks', describe: 'test', run: (ctx) => { asked = [ctx.completed(GONE), ctx.completedAt(GONE)]; return { outcome: 'noop' }; } };
      await runner([step]).runPending({ householdId: 'h' });
      expect(asked).toEqual([true, '2030-01-01T00:00:00.000Z']);
      expect(ledger().steps[GONE].outcome).toBe('noop');
    });

    it('still expires its archive by the date it carries', async () => {
      seedLedger({ [GONE]: { at: '2030-01-01T00:00:00.000Z', outcome: 'done', counts: { archived: 1, deleted: 1, rewritten: 0 } } });
      write(`_archive/${GONE}/junk/a.yml`, 'a: 1\n');
      const clock = () => new Date(Date.parse('2030-01-01T00:00:00Z') + (ARCHIVE_RETENTION_DAYS + 1) * 86400000);
      const { ran, expired } = await runner([], { clock }).runPending({ householdId: 'h' });
      expect(ran).toEqual([]);
      expect(expired).toEqual([GONE]);
      expect(existsSync(path.join(root, '_archive', GONE))).toBe(false);
      expect(ledger().steps[GONE].outcome).toBe('done');
    });
  });

  it('does nothing for a household with no agendas folder', async () => {
    rmSync(root, { recursive: true });
    expect(await runner([removeStep('2030-01-06-remove-junk', 'junk')]).runPending({ householdId: 'h' })).toEqual({ ran: [], expired: [] });
  });
});
