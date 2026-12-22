import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { HOUSEHOLD_APP_CONFIGS } from '#shared/contracts/householdConfig.mjs';
import { createSetupTemplates } from './SetupTemplates.mjs';

const tempRoots = new Set();
const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../..');
const templateText = [
  'enabled: {{SCHOOL_ENABLED}}',
  'learners: {{SCHOOL_LEARNERS}}',
  'teachers: {{SCHOOL_TEACHERS}}',
  'preschool: []',
  'prereaders: []',
  '',
].join('\n');
const intakeText = [
  'app: school',
  'title: School',
  'reload: boot',
  'opt_in: SCHOOL_ENABLED',
  'asks:',
  '  - id: SCHOOL_ENABLED',
  '    kind: yes-no',
  '    prompt: Enable School?',
  '    default: false',
  '  - id: SCHOOL_LEARNERS',
  '    kind: people',
  '    purpose: participation',
  '    when: SCHOOL_ENABLED',
  '    prompt: Who will use School?',
  '    default: "managed & member"',
  '  - id: SCHOOL_TEACHERS',
  '    kind: people',
  '    purpose: authority',
  '    eligible_roles: [member]',
  '    when: SCHOOL_ENABLED',
  '    prompt: Who may teach?',
  '    default: "school:admin"',
  '',
].join('\n');

function rootWithSchool() {
  const root = mkdtempSync(path.join(tmpdir(), 'setup-templates-'));
  tempRoots.add(root);
  const dir = path.join(root, 'household', 'school');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'school.example.yml'), templateText);
  writeFileSync(path.join(dir, 'school.intake.yml'), intakeText);
  const playerDir = path.join(root, 'household', 'player');
  mkdirSync(playerDir, { recursive: true });
  writeFileSync(path.join(playerDir, 'config.example.yml'), 'playback_context:\n  classes: {}\n');
  return root;
}

function draft(overrides = {}) {
  return {
    install: { HOUSEHOLD_NAME: 'Example Home', TIMEZONE: 'UTC' },
    roster: [
      { username: 'owner', display_name: 'Owner', roles: ['owner', 'admin', 'member'], age_group: 'adult', managed: false, grants: [{ app: 'school', role: 'admin', scope: 'all' }], groups: [] },
      { username: 'learner', display_name: 'Learner', roles: ['member'], age_group: 'child', managed: true, groups: ['home'] },
    ],
    groups: [{ id: 'home', label: 'Home', members: ['learner'] }],
    answers: {},
    ...overrides,
  };
}

afterEach(() => {
  for (const root of tempRoots) rmSync(root, { recursive: true, force: true });
  tempRoots.clear();
});

describe('createSetupTemplates', () => {
  it('loads intake questions as sections without exposing templates as data files', () => {
    const templates = createSetupTemplates({ root: rootWithSchool() });
    expect(templates.sections()).toEqual([{ id: 'school', title: 'School', optIn: 'SCHOOL_ENABLED', questions: [
      expect.objectContaining({ id: 'SCHOOL_ENABLED', kind: 'yes-no' }),
      expect.objectContaining({ id: 'SCHOOL_LEARNERS', purpose: 'participation' }),
      expect.objectContaining({ id: 'SCHOOL_TEACHERS', purpose: 'authority' }),
    ] }]);
  });

  it('uses role-expression defaults and ignores answers for hidden questions', () => {
    const templates = createSetupTemplates({ root: rootWithSchool() });
    const result = templates.resolve(draft({
      answers: { SCHOOL_ENABLED: true, SCHOOL_LEARNERS: ['learner'] },
    }));
    expect(result).toEqual({ answers: {
      SCHOOL_ENABLED: true, SCHOOL_LEARNERS: ['learner'], SCHOOL_TEACHERS: ['owner'],
    }, issues: [] });

    const hidden = templates.resolve(draft({ answers: { SCHOOL_ENABLED: false, SCHOOL_LEARNERS: ['unknown'] } }));
    expect(hidden).toEqual({ answers: { SCHOOL_ENABLED: false }, issues: [] });
  });

  it('suggests only existing School administrators and refuses supervised adults and guests as teachers', () => {
    const templates = createSetupTemplates({ root: rootWithSchool() });
    const withoutGrant = draft({ roster: draft().roster.map((person) => ({ ...person, grants: [] })) });
    const missingTeacher = templates.resolve({ ...withoutGrant, answers: { SCHOOL_ENABLED: true, SCHOOL_LEARNERS: ['learner'] } });
    expect(missingTeacher.answers.SCHOOL_TEACHERS).toBeUndefined();
    expect(missingTeacher.issues).toContainEqual(expect.objectContaining({ field: 'SCHOOL_TEACHERS', code: 'empty_authority' }));

    const expanded = draft({ roster: [
      ...draft().roster,
      { username: 'supervised', roles: ['member'], age_group: 'adult', managed: true, groups: [] },
      { username: 'guest', roles: ['guest'], age_group: 'adult', managed: false, groups: [] },
    ] });
    const invalidTeacher = templates.resolve({ ...expanded, answers: {
      SCHOOL_ENABLED: true, SCHOOL_LEARNERS: ['learner'], SCHOOL_TEACHERS: ['supervised'],
    } });
    expect(invalidTeacher.issues).toContainEqual(expect.objectContaining({ field: 'SCHOOL_TEACHERS', code: 'ineligible_authority' }));
    expect(templates.resolve({ ...expanded, answers: {
      SCHOOL_ENABLED: true, SCHOOL_LEARNERS: ['learner'], SCHOOL_TEACHERS: ['guest'],
    } }).issues).toContainEqual(expect.objectContaining({ field: 'SCHOOL_TEACHERS', code: 'ineligible_authority' }));
  });

  it('requires member role for School teachers while preserving admin-only principals', () => {
    const templates = createSetupTemplates({ root: rootWithSchool() });
    const adminOnly = { username: 'admin-only', roles: ['admin'], age_group: 'adult', managed: false, grants: [{ app: 'school', role: 'admin', scope: 'all' }] };
    const ownerOnly = { username: 'owner-only', roles: ['owner', 'admin'], age_group: 'adult', managed: false, grants: [{ app: 'school', role: 'admin', scope: 'all' }] };
    const memberTeacher = { username: 'teacher', roles: ['admin', 'member'], age_group: 'adult', managed: false, grants: [{ app: 'school', role: 'admin', scope: 'all' }] };
    const base = { ...draft(), roster: [...draft().roster, adminOnly, ownerOnly, memberTeacher] };
    for (const username of ['admin-only', 'owner-only']) {
      const invalid = templates.resolve({ ...base, answers: {
        SCHOOL_ENABLED: true, SCHOOL_LEARNERS: ['learner'], SCHOOL_TEACHERS: [username],
      } });
      expect(invalid.issues).toContainEqual(expect.objectContaining({ field: 'SCHOOL_TEACHERS', code: 'member_required' }));
      expect(invalid.issues[0].message).toMatch(/added as a member in Members/);
    }
    expect(templates.resolve({ ...base, answers: {
      SCHOOL_ENABLED: true, SCHOOL_LEARNERS: ['learner'], SCHOOL_TEACHERS: ['teacher'],
    } })).toMatchObject({ answers: { SCHOOL_TEACHERS: ['teacher'] }, issues: [] });
  });

  it('keeps an installed admin-only teacher visible for repair without blocking unrelated setup', () => {
    const templates = createSetupTemplates({ root: rootWithSchool() });
    const legacy = { ...draft({
      roster: [
        { username: 'principal', roles: ['owner', 'admin'], age_group: 'adult', managed: false, grants: [{ app: 'school', role: 'admin', scope: 'all' }] },
        draft().roster[1],
      ],
      answers: { SCHOOL_ENABLED: true, SCHOOL_LEARNERS: ['learner'], SCHOOL_TEACHERS: ['principal'] },
    }) };
    expect(templates.resolve(legacy).issues).toContainEqual(expect.objectContaining({ field: 'SCHOOL_TEACHERS', code: 'member_required' }));
    expect(templates.resolve(legacy, { applied: true })).toMatchObject({ answers: { SCHOOL_TEACHERS: ['principal'] }, issues: [] });
    expect(templates.render(legacy, { applied: true }).issues).toEqual([]);
  });

  it('supports explicit current owner/admin role eligibility for guided authority answers', () => {
    const root = rootWithSchool();
    const intakePath = path.join(root, 'household', 'school', 'school.intake.yml');
    writeFileSync(intakePath, intakeText.replace('    eligible_roles: [member]\n', '    eligible_roles: [owner, admin]\n'));
    const templates = createSetupTemplates({ root });
    const adultMember = { username: 'adult-member', roles: ['member'], age_group: 'adult', managed: false, groups: [] };
    const result = templates.resolve(draft({ roster: [...draft().roster, adultMember], answers: {
      SCHOOL_ENABLED: true, SCHOOL_LEARNERS: ['learner'], SCHOOL_TEACHERS: ['adult-member'],
    } }));
    expect(result.issues).toContainEqual(expect.objectContaining({ field: 'SCHOOL_TEACHERS', code: 'ineligible_authority' }));
  });

  it('reports unknown and invalid visible answers rather than silently dropping them', () => {
    const templates = createSetupTemplates({ root: rootWithSchool() });
    const result = templates.resolve(draft({ answers: {
      SCHOOL_ENABLED: 'yes', SCHOOL_LEARNERS: ['missing'], UNKNOWN_ANSWER: true,
    } }));
    expect(result.issues.map(({ field, code }) => [field, code])).toEqual([
      ['SCHOOL_ENABLED', 'invalid_answer'],
      ['UNKNOWN_ANSWER', 'unknown_question'],
    ]);
  });

  it('renders disabled School explicitly with an empty roster and hashes the source template', () => {
    const root = rootWithSchool();
    const templates = createSetupTemplates({ root });
    const result = templates.render(draft({ answers: { SCHOOL_ENABLED: false } }));
    expect(result.issues).toEqual([]);
    expect(result.files).toHaveLength(2);
    const school = result.files.find((file) => file.path === 'household/school/school.yml');
    const player = result.files.find((file) => file.path === 'household/player/config.yml');
    expect(school).toMatchObject({ path: 'household/school/school.yml', restartRequired: true, optIn: 'SCHOOL_ENABLED' });
    expect(yaml.load(school.content)).toEqual({
      enabled: false, learners: [], teachers: [], preschool: [], prereaders: [],
    });
    expect(school.template_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(player.seedOnly).toBe(true);
    expect(yaml.load(player.content)).toEqual({ playback_context: { classes: {} } });
    expect(player.template_sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('returns a data-free template inventory with stable paths and opt-in metadata', () => {
    const templates = createSetupTemplates({ root: rootWithSchool() });
    const inventory = templates.inventory();
    expect(inventory.find(({ path: filePath }) => filePath === 'household/school/school.yml')).toMatchObject({
      path: 'household/school/school.yml', app: 'school', optIn: 'SCHOOL_ENABLED', seedOnly: false,
    });
    expect(inventory.find(({ path: filePath }) => filePath === 'household/player/config.yml')).toMatchObject({
      path: 'household/player/config.yml', app: '', seedOnly: true,
    });
    expect(inventory.every(({ template_sha256 }) => /^[0-9a-f]{64}$/.test(template_sha256))).toBe(true);
    expect(JSON.stringify(inventory)).not.toContain('Example Home');
  });

  it('recounts the registered apps and renders every shipped template with defaults and valid active answers', () => {
    const templates = createSetupTemplates({ root: path.join(repoRoot, '__config/templates') });
    const registrations = Object.keys(HOUSEHOLD_APP_CONFIGS);
    const inventory = templates.inventory();
    const guided = inventory.filter(file => !file.seedOnly);
    const guidedApps = new Set(guided.map(file => file.app));
    expect(registrations).toHaveLength(54);
    expect(guided).toHaveLength(33);
    expect(guidedApps.size).toBe(guided.length);
    for (const file of guided) expect(file.path).toBe(`household/${HOUSEHOLD_APP_CONFIGS[file.app]}.yml`);
    expect(registrations.filter(app => !guidedApps.has(app))).toHaveLength(21);
    expect(inventory.filter(file => file.seedOnly).map(file => file.path)).toEqual([
      'household/hardware/devices.yml', 'household/screens/kitchen.yml', 'system/config/jobs.yml',
    ]);
    const paths = inventory.map(file => file.path);
    expect(new Set(paths).size).toBe(36);

    const gates = Object.fromEntries(templates.sections().filter(section => section.optIn).map(({ optIn }) => [optIn, true]));
    const active = {
      ...gates,
      AMBIENT_SENSOR: 'sensor.fixture_light',
      CONCIERGE_PERSONALITY: 'Provide short synthetic fixture replies.',
      DEVICE_TRUST_PACKAGES: ['example.fixture.phone'],
      DEVICE_TRUST_SIGNERS: ['a'.repeat(64)],
      FITNESS_PARTICIPANTS: ['learner'],
      INTAKE_SOURCE_ID: 'phone:fixture',
      INTAKE_SCREEN_ID: 'fixture-screen',
      LIBBY_CREDENTIAL_OWNER: 'owner',
      PIANO_LEARNERS: ['learner'],
      WEEKLY_REVIEW_HIDDEN_TAG: 'fixture-tag',
    };
    for (const answers of [{}, active]) {
      const result = templates.render(draft({ answers }));
      expect(result.issues).toEqual([]);
      expect(result.files.map(file => file.path)).toEqual(paths);
      for (const file of result.files) expect(file.content, file.path).not.toContain('{{');
      const piano = yaml.load(result.files.find(file => file.path === 'household/piano/config.yml').content);
      expect(piano.gameAccess.disabledFor).toEqual([]);
    }
  });

  it('returns only packaged seed-only files as generic examples', () => {
    const templates = createSetupTemplates({ root: path.resolve('__config/templates') });
    const jobs = templates.seedExample('system/config/jobs.yml');
    expect(jobs).toMatchObject({ path: 'system/config/jobs.yml', seedOnly: true });
    expect(yaml.load(jobs.content)).toEqual([]);
    expect(templates.seedExample('household/school/school.yml')).toBeNull();
    expect(templates.seedExample('../system/config/auth.yml')).toBeNull();
  });

  it('refuses an enabled School config with no learner or teacher', () => {
    const templates = createSetupTemplates({ root: rootWithSchool() });
    const result = templates.render(draft({ answers: {
      SCHOOL_ENABLED: true, SCHOOL_LEARNERS: [], SCHOOL_TEACHERS: [],
    } }));
    expect(result.files).toEqual([]);
    expect(result.issues.map(({ field, code }) => [field, code])).toEqual([
      ['SCHOOL_LEARNERS', 'empty_participation'],
      ['SCHOOL_TEACHERS', 'empty_authority'],
    ]);
  });

  it('requires valid Device Trust allowlists only when opted in', () => {
    const templates = createSetupTemplates({ root: path.resolve('__config/templates') });
    const disabled = templates.render(draft({ answers: { DEVICE_TRUST_ENABLED: false } }));
    expect(disabled.issues).toEqual([]);
    const disabledFile = disabled.files.find(({ path: filePath }) => filePath === 'household/device-trust/config.yml');
    expect(yaml.load(disabledFile.content)).toEqual({ allowed_packages: [], allowed_signers: [] });
    const missing = templates.render(draft({ answers: { DEVICE_TRUST_ENABLED: true } }));
    expect(missing.issues.map(({ field, code }) => [field, code])).toEqual([
      ['DEVICE_TRUST_PACKAGES', 'required_when_enabled'],
      ['DEVICE_TRUST_SIGNERS', 'required_when_enabled'],
    ]);
    const invalid = templates.render(draft({ answers: {
      DEVICE_TRUST_ENABLED: true,
      DEVICE_TRUST_PACKAGES: ['not a package'],
      DEVICE_TRUST_SIGNERS: ['not a digest'],
    } }));
    expect(invalid.files).toEqual([]);
    expect(invalid.issues.map(({ field, code }) => [field, code])).toEqual([
      ['DEVICE_TRUST_PACKAGES', 'invalid_answer'],
      ['DEVICE_TRUST_SIGNERS', 'invalid_answer'],
    ]);
    const valid = templates.render(draft({ answers: {
      DEVICE_TRUST_ENABLED: true,
      DEVICE_TRUST_PACKAGES: ['example.fixture.phone'],
      DEVICE_TRUST_SIGNERS: ['a'.repeat(64)],
    } }));
    expect(valid.issues).toEqual([]);
    const file = valid.files.find(({ path: filePath }) => filePath === 'household/device-trust/config.yml');
    expect(file).toMatchObject({ optIn: 'DEVICE_TRUST_ENABLED', restartRequired: false });
    expect(yaml.load(file.content)).toEqual({
      allowed_packages: ['example.fixture.phone'],
      allowed_signers: ['a'.repeat(64)],
    });
  });

  it('validates kept School files and reports conflicting legacy students', () => {
    const templates = createSetupTemplates({ root: rootWithSchool() });
    const valid = { enabled: true, learners: ['learner'], teachers: ['owner'] };
    expect(templates.validateFile('household/school/school.yml', valid, draft())).toEqual([]);
    expect(templates.validateFile('household/school/school.yml', {
      ...valid, students: ['owner'],
    }, draft()).map(({ field, code }) => [field, code])).toEqual([
      ['SCHOOL_LEARNERS', 'conflicting_learner_keys'],
    ]);
    expect(templates.validateFile('household/config/school.yml', valid, draft())).toEqual([]);
  });

  it.each(['yes', 'no'])('round-trips typed each/if blocks with %s as text', (mode) => {
    const root = rootWithSchool();
    const dir = path.join(root, 'household', 'school');
    writeFileSync(path.join(dir, 'school.intake.yml'), `${intakeText}  - id: SCHOOL_START_LEVELS\n    kind: people-values\n    people: SCHOOL_LEARNERS\n    of: { kind: choice, values: ["White Keys", "All Keys"] }\n    prompt: Choose a start level\n    default: "White Keys"\n  - id: SCHOOL_CONTENT\n    kind: content\n    prompt: Choose offline content\n    default: []\n  - id: SCHOOL_LABEL\n    kind: text\n    prompt: School label\n    default: "The #1 House"\n  - id: SCHOOL_MODE\n    kind: choice\n    values: ["yes", "no"]\n    prompt: A YAML-like string\n    default: "yes"\n`);
    writeFileSync(path.join(dir, 'school.example.yml'), `${templateText}progress:\n  start_levels:\n{{#each SCHOOL_START_LEVELS}}\n    {{username}}: {{value}}\n{{/each}}\ncontent:\n{{#each SCHOOL_CONTENT}}\n  - {{item}}\n{{/each}}\nlabel: {{SCHOOL_LABEL}}\nmode: {{SCHOOL_MODE}}\n{{#if SCHOOL_ENABLED}}\nactive: true\n{{else}}\nactive: false\n{{/if}}`);
    const templates = createSetupTemplates({ root });
    const oddNames = ['123', 'true', 'null', '[Smiths]', 'Zoë', 'Smith: Family'];
    const people = oddNames.map((username) => ({ username, display_name: username, roles: ['member'], age_group: 'child', managed: true, groups: [] }));
    const result = templates.render(draft({ roster: [...draft().roster, ...people], answers: { SCHOOL_ENABLED: true, SCHOOL_LEARNERS: oddNames, SCHOOL_CONTENT: ['item-1'], SCHOOL_MODE: mode } }));
    expect(result.issues).toEqual([]);
    const school = yaml.load(result.files.find((file) => file.path === 'household/school/school.yml').content);
    expect(school).toMatchObject({
      learners: oddNames, progress: { start_levels: Object.fromEntries(oddNames.map((username) => [username, 'White Keys'])) },
      content: ['item-1'], label: 'The #1 House', mode, active: true,
    });
  });

  it('checks patterned text/content IDs and active-only required lists', () => {
    const root = rootWithSchool();
    const dir = path.join(root, 'household', 'school');
    writeFileSync(path.join(dir, 'school.intake.yml'), `${intakeText}  - id: SCHOOL_SENSOR\n    kind: text\n    pattern: '^sensor\\.[a-z0-9_]{1,80}$'\n    prompt: Sensor entity\n    default: sensor.room\n  - id: SCHOOL_TAGS\n    kind: content\n    item_pattern: '^[a-z0-9][a-z0-9-]{0,25}$'\n    prompt: Tags\n    default: []\nrequired_when_enabled: [SCHOOL_TAGS]\n`);
    const templates = createSetupTemplates({ root });
    const invalid = templates.resolve(draft({ answers: {
      SCHOOL_ENABLED: true, SCHOOL_LEARNERS: ['learner'], SCHOOL_TAGS: ['bad id'], SCHOOL_SENSOR: 'sensor.room',
    } }));
    expect(invalid.issues).toContainEqual(expect.objectContaining({ field: 'SCHOOL_TAGS', code: 'invalid_answer' }));
    const required = templates.resolve(draft({ answers: { SCHOOL_ENABLED: true, SCHOOL_LEARNERS: ['learner'] } }));
    expect(required.issues).toContainEqual(expect.objectContaining({ field: 'SCHOOL_TAGS', code: 'required_when_enabled' }));
  });

  it('rejects forward dependencies and ignores paths outside registered outputs', () => {
    const root = rootWithSchool();
    const dir = path.join(root, 'household', 'school');
    writeFileSync(path.join(dir, 'school.intake.yml'), intakeText.replace('when: SCHOOL_ENABLED', 'when: SCHOOL_TEACHERS'));
    expect(() => createSetupTemplates({ root })).toThrow(/earlier yes-no question/);
    writeFileSync(path.join(dir, 'school.intake.yml'), intakeText);
    const templates = createSetupTemplates({ root });
    expect(templates.validateFile('../school/school.yml', { enabled: false }, draft())).toEqual([]);
  });

  it.each(['after-restart', null])('refuses the invalid reload policy %s', (reload) => {
    const root = rootWithSchool();
    const file = path.join(root, 'household', 'school', 'school.intake.yml');
    writeFileSync(file, intakeText.replace('reload: boot', `reload: ${JSON.stringify(reload)}`));
    expect(() => createSetupTemplates({ root })).toThrow(/reload.*boot.*live/);
  });

  it('attributes an unregistered intake output to its originating question', () => {
    const root = rootWithSchool();
    const dir = path.join(root, 'household', 'school');
    writeFileSync(path.join(dir, 'unregistered.example.yml'), templateText);
    writeFileSync(path.join(dir, 'unregistered.intake.yml'), intakeText);
    expect(() => createSetupTemplates({ root })).toThrow(expect.objectContaining({
      status: 503, code: 'store_unreadable', field: 'SCHOOL_ENABLED',
      message: expect.stringMatching(/registered household config path/),
    }));
  });

  it('names the question for an undeclared slot', () => {
    const root = rootWithSchool();
    const file = path.join(root, 'household', 'school', 'school.example.yml');
    writeFileSync(file, `${templateText}unfilled: {{SCHOOL_MISSING}}\n`);
    expect(() => createSetupTemplates({ root })).toThrow(/SCHOOL_MISSING.*not declared/);
  });

  it('rejects if/each blocks whose question types do not match', () => {
    const root = rootWithSchool();
    const file = path.join(root, 'household', 'school', 'school.example.yml');
    writeFileSync(file, `${templateText}{{#if SCHOOL_LEARNERS}}\nactive: true\n{{/if}}\n{{#each SCHOOL_ENABLED}}\n- {{item}}\n{{/each}}`);
    const result = createSetupTemplates({ root }).render(draft({ answers: { SCHOOL_ENABLED: true, SCHOOL_LEARNERS: ['learner'] } }));
    expect(result.files).toEqual([]);
    expect(result.issues.map(({ field, code }) => [field, code])).toEqual([
      ['SCHOOL_LEARNERS', 'invalid_if'], ['SCHOOL_ENABLED', 'invalid_each'],
    ]);
  });

  it('requires optional intake gates to be first, yes-no questions defaulting false', () => {
    const root = rootWithSchool();
    const dir = path.join(root, 'household', 'school');
    writeFileSync(path.join(dir, 'school.intake.yml'), intakeText.replace('default: false', 'default: true'));
    expect(() => createSetupTemplates({ root })).toThrow(/opt_in.*default false/);
  });
});
