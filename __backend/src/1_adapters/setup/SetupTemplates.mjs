import { createHash } from 'node:crypto';
import path from 'node:path';
import yaml from 'js-yaml';
import { fileExists, readDirectory, readTextFromPath } from '../../0_system/utils/FileIO.mjs';
import { HOUSEHOLD_APP_CONFIGS } from '#shared/contracts/householdConfig.mjs';
import { SetupProblem } from '#shared-contracts/setupProblems.mjs';

const QUESTION_KINDS = new Set(['yes-no', 'choice', 'text', 'person', 'people', 'people-values', 'group', 'content']);
const SLOT = /\{\{([A-Z][A-Z0-9_]*)\}\}/g;
const IF_BLOCK = /\{\{#if ([A-Z][A-Z0-9_]*)\}\}([\s\S]*?)(?:\{\{else\}\}([\s\S]*?))?\{\{\/if\}\}/g;
const EACH_BLOCK = /\{\{#each ([A-Z][A-Z0-9_]*)\}\}([\s\S]*?)\{\{\/each\}\}/g;

/** Load setup intakes and render their paired templates without touching data. */
export function createSetupTemplates({ root } = {}) {
  if (!root || !path.isAbsolute(root)) throw new Error('createSetupTemplates requires an absolute template root');
  const definitions = loadDefinitions(root);
  const sections = definitions.filter(({ hasIntake }) => hasIntake).map(({ intake }) => ({
    id: intake.app,
    title: intake.title ?? titleCase(intake.app),
    ...(intake.opt_in ? { optIn: intake.opt_in } : {}),
    questions: intake.asks.map((question) => structuredClone(question)),
  }));
  const questions = new Map();
  const questionsByApp = new Map();
  for (const { intake } of definitions) {
    for (const question of intake.asks) {
      if (questions.has(question.id)) throw new Error(`duplicate setup question '${question.id}'`);
      question.app = intake.app;
      questions.set(question.id, question);
      questionsByApp.set(`${intake.app}:${question.id}`, question);
    }
  }
  for (const question of questions.values()) {
    const parent = question.when && questions.get(question.when);
    if (question.when && !parent) throw new Error(`question '${question.id}' has unknown condition '${question.when}'`);
    if (question.when && (parent.kind !== 'yes-no' || parent.app !== question.app || parent.order >= question.order)) {
      throw new Error(`question '${question.id}' condition '${question.when}' must be an earlier yes-no question`);
    }
    if (question.kind === 'people-values') {
      const people = questionsByApp.get(`${question.app}:${question.people}`);
      if (!people || people.kind !== 'people' || people.order >= question.order) {
        throw new Error(`question '${question.id}' must reference an earlier people question`);
      }
      if (!isPlainObject(question.of) || !['choice', 'text', 'yes-no'].includes(question.of.kind)) {
        throw new Error(`question '${question.id}' has an unsupported people-values value kind`);
      }
    }
  }

  function templateAnswers(effective, roster, groups) {
    const values = { ...effective };
    const availableGroups = Array.isArray(groups) ? groups : [];
    for (const question of questions.values()) {
      if (question.kind !== 'group' || !Object.hasOwn(values, question.id)) continue;
      const members = new Set(availableGroups.find(group => group?.id === effective[question.id])?.members ?? []);
      values[question.id] = roster.filter(person => person && members.has(person.username)
        && (question.purpose !== 'participation' || !person.roles?.includes('guest')))
        .map(person => person.username);
    }
    if (typeof effective.SCHOOL_LEARNER_GROUP === 'string') {
      values.SCHOOL_LEARNERS = values.SCHOOL_LEARNER_GROUP;
    }
    return values;
  }

  function resolve(draft = {}, { applied = false } = {}) {
    const issues = [];
    const input = draft?.answers ?? {};
    if (!isPlainObject(input)) {
      return { answers: {}, issues: [issue('answers', 'invalid_answers', 'Answers must be an object.')] };
    }
    const unknownIssues = Object.keys(input)
      .filter((key) => !questions.has(key))
      .map((key) => issue(key, 'unknown_question', `Unknown setup question '${key}'.`));

    const effective = {};
    const roster = Array.isArray(draft.roster) ? draft.roster : [];
    for (const { intake } of definitions) {
      for (const question of intake.asks) {
        const visible = isVisible(question, effective);
        if (!visible) continue;
        const provided = Object.hasOwn(input, question.id);
        const raw = provided ? input[question.id] : evaluateDefault(question.default, question, roster, draft.groups ?? [], effective);
        const result = validateAnswer(question, raw, roster, draft.groups ?? [], effective, { applied });
        if (result.issue) issues.push(result.issue);
        else if (result.value !== OMIT) effective[question.id] = result.value;
      }
    }

    validateActiveApps(definitions, effective, templateAnswers(effective, roster, draft.groups ?? []), issues);
    issues.push(...unknownIssues);
    return { answers: effective, issues };
  }

  function render(draft = {}, { applied = false } = {}) {
    const resolved = resolve(draft, { applied });
    if (resolved.issues.length) return { files: [], issues: resolved.issues };
    const computed = templateAnswers(resolved.answers, Array.isArray(draft.roster) ? draft.roster : [], draft.groups);
    const files = [];
    const issues = [];
    for (const definition of definitions) {
      const answers = { ...computed };
      for (const question of definition.intake.asks) {
        if (!Object.hasOwn(answers, question.id)) answers[question.id] = inactiveValue(question);
      }
      const template = expandBlocks(definition.templateText, answers, questions, issues, definition.dataPath);
      const content = template.replace(SLOT, (token, key) => {
        if (!definition.questionIds.has(key)) {
          issues.push(issue(key, 'unanswered_slot', `Template '${definition.dataPath}' uses undeclared question '${key}'.`));
          return token;
        }
        if (!Object.hasOwn(answers, key)) {
          issues.push(issue(key, 'unanswered_slot', `Template has no effective answer for '${key}'.`));
          return token;
        }
        return encodeYamlValue(answers[key]);
      });
      const unexpanded = [...content.matchAll(SLOT)];
      if (unexpanded.length) {
        for (const [, key] of unexpanded) issues.push(issue(key, 'unknown_slot', `Template uses unknown slot '${key}'.`));
        continue;
      }
      if (/\{\{[^{}]+\}\}/.test(content)) {
        issues.push(issue(definition.dataPath, 'unexpanded_block', `Template '${definition.dataPath}' has an invalid or unexpanded block.`));
        continue;
      }
      let parsed;
      try {
        parsed = yaml.load(content);
      } catch (error) {
        issues.push(issue(definition.dataPath, 'invalid_yaml', 'Rendered YAML is invalid.'));
        continue;
      }
      const validation = validateRendered(definition, parsed, computed);
      if (validation.length) {
        issues.push(...validation);
        continue;
      }
      files.push({
        path: definition.dataPath,
        content,
        template_sha256: createHash('sha256').update(definition.templateText).digest('hex'),
        restartRequired: definition.intake.reload === 'boot',
        ...(definition.intake.opt_in ? { optIn: definition.intake.opt_in } : {}),
        ...(definition.hasIntake ? {} : { seedOnly: true }),
      });
    }
    return issues.length ? { files: [], issues } : { files, issues };
  }

  function validateFile(filePath, parsed, draft = {}) {
    const normalized = String(filePath ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
    const definition = definitions.find((candidate) => candidate.dataPath === normalized);
    if (!definition || definition.intake.app !== 'school') return [];
    return validateSchoolFile(parsed, draft);
  }

  function inventory() {
    return definitions.map((definition) => ({
      path: definition.dataPath,
      template_sha256: createHash('sha256').update(definition.templateText).digest('hex'),
      app: definition.intake.app,
      ...(definition.intake.opt_in ? { optIn: definition.intake.opt_in } : {}),
      seedOnly: !definition.hasIntake,
      restartRequired: definition.intake.reload === 'boot',
    }));
  }

  function seedExample(filePath) {
    const normalized = String(filePath ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
    const definition = definitions.find((candidate) => candidate.dataPath === normalized);
    if (!definition || definition.hasIntake) return null;
    return {
      path: definition.dataPath,
      content: definition.templateText,
      template_sha256: createHash('sha256').update(definition.templateText).digest('hex'),
      seedOnly: true,
    };
  }

  return { sections: () => structuredClone(sections), resolve, render, validateFile, inventory, seedExample };
}

function loadDefinitions(root) {
  const templates = walk(root).filter((file) => file.endsWith('.example.yml'));
  const absoluteRoot = path.resolve(root);
  const definitions = [];
  for (const templatePath of templates) {
    const intakePath = templatePath.replace(/\.example\.yml$/, '.intake.yml');
    const hasIntake = fileExists(intakePath);
    const intake = hasIntake ? yaml.load(readTextFromPath(intakePath)) : { app: '', asks: [] };
    const questionIds = new Set();
    if (hasIntake) {
      validateIntake(intake, intakePath);
      const registeredPath = HOUSEHOLD_APP_CONFIGS[intake.app];
      if (!registeredPath || `household/${registeredPath}.yml` !== relativeNativePath(root, templatePath)) {
        const field = intake.asks[0]?.id ?? 'app';
        throw new SetupProblem(503, 'store_unreadable', `Setup intake for '${field}' must use its registered household config path.`, field);
      }
      if (intake.opt_in !== undefined) {
        const firstQuestion = intake.asks[0];
        if (typeof intake.opt_in !== 'string' || !firstQuestion || firstQuestion.id !== intake.opt_in
            || firstQuestion.kind !== 'yes-no' || firstQuestion.default !== false) {
          throw new Error(`${intakePath}: opt_in must name the first yes-no question with default false`);
        }
      }
      intake.asks.forEach((question, order) => { question.order = order; questionIds.add(question.id); });
    }
    const templateText = readTextFromPath(templatePath);
    const resolvedTemplate = path.resolve(templatePath);
    const relativeNative = path.relative(absoluteRoot, resolvedTemplate);
    if (!relativeNative || relativeNative.startsWith(`..${path.sep}`) || path.isAbsolute(relativeNative)) {
      throw new Error(`template path escapes registered root: '${templatePath}'`);
    }
    const relativeTemplate = relativeNative.split(path.sep).join('/');
    const dataPath = relativeTemplate.replace(/\.example\.yml$/, '.yml');
    if (!/^[-A-Za-z0-9_./]+\.yml$/.test(dataPath) || dataPath.split('/').includes('..')) {
      throw new Error(`unsafe setup output path '${dataPath}'`);
    }
    for (const [, key] of templateText.matchAll(SLOT)) {
      if (!questionIds.has(key)) throw new Error(`${dataPath}: slot '${key}' is not declared by its intake`);
    }
    for (const [, key] of templateText.matchAll(/\{\{#(?:if|each) ([A-Z][A-Z0-9_]*)\}\}/g)) {
      if (!questionIds.has(key)) throw new Error(`${dataPath}: block '${key}' is not declared by its intake`);
    }
    definitions.push({ intake, hasIntake, intakePath, templatePath, templateText, dataPath, questionIds });
  }
  return definitions.sort((a, b) => a.dataPath.localeCompare(b.dataPath));
}

function relativeNativePath(root, templatePath) {
  const rootAbsolute = path.resolve(root);
  const templateAbsolute = path.resolve(templatePath);
  const relative = path.relative(rootAbsolute, templateAbsolute);
  return relative.split(path.sep).join('/').replace(/\.example\.yml$/, '.yml');
}

function validateIntake(intake, file) {
  if (!isPlainObject(intake) || typeof intake.app !== 'string' || !intake.app.trim()) {
    throw new Error(`${file}: intake must declare an app`);
  }
  if (Object.hasOwn(intake, 'reload') && !['boot', 'live'].includes(intake.reload)) {
    throw new Error(`${file}: reload must be 'boot' or 'live'`);
  }
  if (!Array.isArray(intake.asks)) throw new Error(`${file}: intake asks must be an array`);
  const ids = new Set();
  for (const [index, question] of intake.asks.entries()) {
    if (!isPlainObject(question) || typeof question.id !== 'string' || !/^[A-Z][A-Z0-9_]*$/.test(question.id)) {
      throw new Error(`${file}: asks[${index}] needs an uppercase id`);
    }
    if (!QUESTION_KINDS.has(question.kind)) throw new Error(`${file}: asks[${index}] has unsupported kind '${question.kind}'`);
    if (typeof question.prompt !== 'string' || !question.prompt.trim()) throw new Error(`${file}: asks[${index}] needs a prompt`);
    if (ids.has(question.id)) throw new Error(`${file}: duplicate question '${question.id}'`);
    ids.add(question.id);
    if (question.purpose && !['authority', 'participation', 'exclusion'].includes(question.purpose)) {
      throw new Error(`${file}: asks[${index}] has invalid purpose '${question.purpose}'`);
    }
    if (question.eligible_roles !== undefined) {
      if (question.kind !== 'people' || question.purpose !== 'authority'
          || !Array.isArray(question.eligible_roles) || !question.eligible_roles.length
          || question.eligible_roles.some((role) => !['owner', 'admin', 'member'].includes(role))) {
        throw new Error(`${file}: asks[${index}] eligible_roles must be valid household roles on an authority people question`);
      }
    }
    if (['person', 'people'].includes(question.kind) && !['authority', 'participation', 'exclusion'].includes(question.purpose)) {
      throw new Error(`${file}: asks[${index}] ${question.kind} needs a purpose`);
    }
    if (question.allow_empty !== undefined && typeof question.allow_empty !== 'boolean') {
      throw new Error(`${file}: asks[${index}] allow_empty must be boolean`);
    }
    if (question.pattern !== undefined) {
      if (question.kind !== 'text' || typeof question.pattern !== 'string' || question.pattern.length > 256) {
        throw new Error(`${file}: asks[${index}] pattern is only supported for text questions`);
      }
      try { new RegExp(question.pattern); }
      catch { throw new Error(`${file}: asks[${index}] pattern must be a valid regular expression`); }
    }
    if (question.item_pattern !== undefined) {
      if (question.kind !== 'content' || typeof question.item_pattern !== 'string' || question.item_pattern.length > 256) {
        throw new Error(`${file}: asks[${index}] item_pattern is only supported for content questions`);
      }
      try { new RegExp(question.item_pattern); }
      catch { throw new Error(`${file}: asks[${index}] item_pattern must be a valid regular expression`); }
    }
    if (question.kind === 'choice' && (!Array.isArray(question.values) || !question.values.length)) {
      throw new Error(`${file}: asks[${index}] choice needs listed values`);
    }
    if (question.kind === 'people-values' && (!Array.isArray(question.values) && !['choice', 'text', 'yes-no'].includes(question.of?.kind))) {
      throw new Error(`${file}: asks[${index}] people-values needs a supported nested kind`);
    }
  }
  if (intake.required_when_enabled !== undefined) {
    if (!Array.isArray(intake.required_when_enabled) || intake.required_when_enabled.some((id) => !ids.has(id))) {
      throw new Error(`${file}: required_when_enabled must list declared question ids`);
    }
  }
}

function walk(root) {
  return readDirectory(root, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) return walk(full);
    return entry.isFile() ? [full] : [];
  });
}

function isVisible(question, effective) {
  if (question.when === undefined) return true;
  if (typeof question.when !== 'string' || !Object.hasOwn(effective, question.when)
      || typeof effective[question.when] !== 'boolean') return false;
  return effective[question.when] === true;
}

function validateAnswer(question, raw, roster, groups, effective, context = {}) {
  if (raw === undefined) {
    return { issue: issue(question.id, 'required_answer', `Answer '${question.id}' is required.`) };
  }
  switch (question.kind) {
    case 'yes-no':
      return typeof raw === 'boolean'
        ? { value: raw }
        : { issue: issue(question.id, 'invalid_answer', `Answer '${question.id}' must be true or false.`) };
    case 'choice':
      return Array.isArray(question.values) && question.values.includes(raw)
        ? { value: raw }
        : { issue: issue(question.id, 'invalid_answer', `Answer '${question.id}' must be one of its listed values.`) };
    case 'text':
      if (typeof raw !== 'string' || !raw.trim()) {
        return { issue: issue(question.id, 'invalid_answer', `Answer '${question.id}' must be non-empty text.`) };
      }
      if (question.pattern && !new RegExp(question.pattern).test(raw.trim())) {
        return { issue: issue(question.id, 'invalid_answer', `Answer '${question.id}' has an invalid format.`) };
      }
      return { value: raw.trim() };
    case 'person':
      return typeof raw === 'string' && roster.some((person) => person?.username === raw)
        ? { value: raw }
        : { issue: issue(question.id, 'invalid_person', `Answer '${question.id}' must name a roster member.`) };
    case 'people':
      return validatePeople(question, raw, roster, context);
    case 'people-values': {
      if (!isPlainObject(raw)) return { issue: issue(question.id, 'invalid_answer', `Answer '${question.id}' must be a username-to-value map.`) };
      const names = question.people ? (effective[question.people] ?? []) : roster.map(({ username }) => username);
      if (Object.keys(raw).some((username) => !names.includes(username))) {
        return { issue: issue(question.id, 'invalid_person', `Answer '${question.id}' includes someone outside its people selection.`) };
      }
      const valueKind = question.of?.kind;
      const values = {};
      for (const [username, value] of Object.entries(raw)) {
        const valid = valueKind === 'yes-no' ? typeof value === 'boolean'
          : valueKind === 'text' ? typeof value === 'string' && !!value.trim()
            : Array.isArray(question.of?.values) && question.of.values.includes(value);
        if (!valid) return { issue: issue(question.id, 'invalid_answer', `Answer '${question.id}' has an invalid value for '${username}'.`) };
        values[username] = value;
      }
      return { value: values };
    }
    case 'content':
      if (!Array.isArray(raw) || raw.some((id) => typeof id !== 'string' || !id.trim())) {
        return { issue: issue(question.id, 'invalid_answer', `Answer '${question.id}' must be a list of content ids.`) };
      }
      if (question.item_pattern && raw.some((id) => !new RegExp(question.item_pattern).test(id))) {
        return { issue: issue(question.id, 'invalid_answer', `Answer '${question.id}' contains an invalid id.`) };
      }
      return { value: [...new Set(raw)] };
    case 'group': {
      const group = Array.isArray(groups) ? groups.find((candidate) => candidate?.id === raw) : null;
      if (raw === null && question.allow_empty === true) return { value: null };
      return typeof raw === 'string' && group
        ? { value: raw }
        : { issue: issue(question.id, 'invalid_group', `Answer '${question.id}' must name a household group.`) };
    }
    default:
      return { issue: issue(question.id, 'invalid_intake', `Question '${question.id}' has an unsupported kind.`) };
  }
}

function validatePeople(question, raw, roster, { applied = false } = {}) {
  if (!Array.isArray(raw) || raw.some((username) => typeof username !== 'string')) {
    return { issue: issue(question.id, 'invalid_answer', `Answer '${question.id}' must be a list of usernames.`) };
  }
  if (new Set(raw).size !== raw.length) {
    return { issue: issue(question.id, 'duplicate_person', `Answer '${question.id}' contains a duplicate person.`) };
  }
  if (!raw.length && question.allow_empty !== true) {
    return { issue: issue(question.id, question.purpose === 'authority' ? 'empty_authority' : 'empty_participation', `Choose at least one person for '${question.id}'.`) };
  }
  const peopleByName = new Map(roster.map((person) => [person?.username, person]));
  const missing = raw.filter((username) => !peopleByName.has(username));
  if (missing.length) return { issue: issue(question.id, 'invalid_person', `Answer '${question.id}' contains a person outside the roster.`) };
  if (question.purpose === 'authority') {
    // Preserve installed School entries for Members remediation, but keep
    // authority eligibility strict for every new Setup answer.
    const preserveInstalledSchoolAuthority = applied && question.id === 'SCHOOL_TEACHERS';
    const memberRequired = question.eligible_roles?.includes('member');
    if (memberRequired && !preserveInstalledSchoolAuthority && raw.some((username) => {
      const person = peopleByName.get(username);
      return person?.age_group === 'adult' && person.managed !== true
        && !(person.roles ?? []).includes('guest') && !(person.roles ?? []).includes('managed')
        && !(person.roles ?? []).includes('member');
    })) {
      return { issue: issue(question.id, 'member_required', 'School teachers must be eligible adult household members. An owner/admin-only principal must first be added as a member in Members.') };
    }
    const eligibleRoles = preserveInstalledSchoolAuthority
      ? (question.eligible_roles ?? []).filter((role) => role !== 'member')
      : question.eligible_roles;
    const ineligible = raw.filter((username) => !isEligibleAuthority(peopleByName.get(username), eligibleRoles));
    if (ineligible.length) return { issue: issue(question.id, 'ineligible_authority', `Answer '${question.id}' may include only eligible adults.`) };
  }
  return { value: [...raw] };
}

function evaluateDefault(expression, question, roster, groups, effective = {}) {
  if (expression === undefined) return undefined;
  if (question.kind === 'people-values') {
    if (isPlainObject(expression)) return expression;
    const selected = effective[question.people] ?? [];
    return Object.fromEntries(selected.map((username) => [username, expression]));
  }
  if (question.kind === 'person') {
    if (typeof expression !== 'string') return expression;
    const first = /^first\((.*)\)$/.exec(expression.trim());
    const predicate = compileRoleExpression(first ? first[1] : expression);
    if (!predicate) return expression;
    const selected = roster.find((person) => predicate(person, groups));
    return selected?.username;
  }
  if (question.kind !== 'people') return expression;
  if (expression === 'none') return [];
  if (typeof expression !== 'string') return expression;
  const first = /^first\((.*)\)$/.exec(expression.trim());
  const selector = first ? first[1] : expression;
  const predicate = compileRoleExpression(selector);
  if (!predicate) return expression;
  const selected = roster.filter((person) => predicate(person, groups)).map((person) => person.username);
  return first ? selected.slice(0, 1) : selected;
}

function compileRoleExpression(expression) {
  const tokens = expression.match(/first|[A-Za-z0-9_:-]+|[!&|()]/g);
  if (!tokens?.length || tokens.join('') !== expression.replace(/\s+/g, '')) return null;
  let cursor = 0;
  const parsePrimary = () => {
    if (tokens[cursor] === '!') { cursor += 1; const inner = parsePrimary(); return inner && ((person, groups) => !inner(person, groups)); }
    if (tokens[cursor] === '(') {
      cursor += 1; const inner = parseOr();
      if (tokens[cursor] !== ')') return null;
      cursor += 1; return inner;
    }
    const term = tokens[cursor++];
    if (!term) return null;
    return (person, groups) => matchesRoleTerm(person, term, groups);
  };
  const parseAnd = () => {
    let left = parsePrimary();
    while (left && tokens[cursor] === '&') {
      cursor += 1; const right = parsePrimary();
      if (!right) return null;
      const previous = left; left = (person, groups) => previous(person, groups) && right(person, groups);
    }
    return left;
  };
  const parseOr = () => {
    let left = parseAnd();
    while (left && tokens[cursor] === '|') {
      cursor += 1; const right = parseAnd();
      if (!right) return null;
      const previous = left; left = (person, groups) => previous(person, groups) || right(person, groups);
    }
    return left;
  };
  const predicate = parseOr();
  return predicate && cursor === tokens.length ? predicate : null;
}

function matchesRoleTerm(person = {}, term, groups = []) {
  if (term === 'managed') return person.managed === true;
  if (['owner', 'admin', 'member', 'guest'].includes(term)) return (person.roles ?? []).includes(term);
  if (term.startsWith('group:')) return (person.groups ?? []).includes(term.slice(6))
    || (groups.find((group) => group.id === term.slice(6))?.members ?? []).includes(person.username);
  const match = /^([a-z0-9-]+):admin$/.exec(term);
  if (match) return (person.grants ?? []).some((grant) => grant.app === match[1] && grant.role === 'admin');
  return false;
}

function isEligibleAuthority(person, eligibleRoles = []) {
  const roles = person?.roles ?? [];
  return person?.age_group === 'adult' && person.managed !== true && !roles.includes('guest')
    && !roles.includes('managed') && (!eligibleRoles.length || eligibleRoles.some((role) => roles.includes(role)));
}

function validateActiveApps(definitions, answers, computed, issues) {
  for (const { intake } of definitions) {
    const activeQuestion = intake.opt_in
      ?? intake.asks.find((question) => question.id === `${intake.app.toUpperCase()}_ENABLED`)?.id;
    if (activeQuestion && answers[activeQuestion] !== true) continue;
    for (const field of intake.required_when_enabled ?? []) {
      const value = computed[field];
      const present = Array.isArray(value) ? value.length > 0 : typeof value === 'string' && value.trim().length > 0;
      if (!present && !issues.some((item) => item.field === field)) {
        issues.push(issue(field, 'required_when_enabled', `Answer '${field}' is required when ${activeQuestion ?? 'this app'} is enabled.`));
      }
    }
    if (intake.app === 'school' && answers.SCHOOL_ENABLED === true) {
      const selectedGroup = typeof answers.SCHOOL_LEARNER_GROUP === 'string';
      const learnerField = selectedGroup ? 'SCHOOL_LEARNER_GROUP' : 'SCHOOL_LEARNERS';
      const learners = computed.SCHOOL_LEARNERS;
      const teachers = answers.SCHOOL_TEACHERS;
      if (!learners?.length && !issues.some((item) => ['SCHOOL_LEARNER_GROUP', 'SCHOOL_LEARNERS'].includes(item.field))) {
        issues.push(issue(learnerField, 'empty_participation', selectedGroup
          ? 'Choose a group with at least one eligible learner.' : 'School needs at least one learner when enabled.'));
      }
      if (!teachers?.length && !issues.some((item) => item.field === 'SCHOOL_TEACHERS')) {
        issues.push(issue('SCHOOL_TEACHERS', 'empty_authority', 'School needs at least one teacher when enabled.'));
      }
    }
  }
}

function expandBlocks(template, answers, questions, issues, dataPath) {
  let result = template.replace(IF_BLOCK, (block, key, whenTrue, whenFalse = '') => {
    const question = questions.get(key);
    if (!question || question.kind !== 'yes-no') {
      issues.push(issue(key, 'invalid_if', `Template '${dataPath}' if-block must reference a yes-no question.`));
      return '';
    }
    return answers[key] === true ? whenTrue : whenFalse;
  });
  result = result.replace(EACH_BLOCK, (block, key, body) => {
    const question = questions.get(key);
    if (!question || !['people', 'people-values', 'group', 'content'].includes(question.kind)) {
      issues.push(issue(key, 'invalid_each', `Template '${dataPath}' each-block must reference a people, people-values, group, or content question.`));
      return '';
    }
    const value = answers[key];
    const entries = question.kind === 'people-values' && isPlainObject(value)
      ? Object.entries(value).map(([username, entry]) => ({ username, person: username, value: entry, item: entry }))
      : Array.isArray(value) ? value.map((item) => ({ username: item, person: item, value: item, item })) : [];
    return entries.map((entry) => body.replace(/\{\{(username|person|value|item)\}\}/g,
      (token, local) => encodeYamlValue(entry[local]))).join('');
  });
  if (/\{\{#(?:if|each)\b/.test(result)) {
    issues.push(issue(dataPath, 'unclosed_block', `Template '${dataPath}' has an unclosed or malformed block.`));
  }
  return result;
}

function validateRendered(definition, parsed, answers) {
  if (!definition.hasIntake) return [];
  if (!isPlainObject(parsed)) return [issue(definition.dataPath, 'invalid_config', 'Rendered app configuration must be a mapping.')];
  if (definition.intake.app === 'school') {
    const errors = [];
    if (typeof parsed.enabled !== 'boolean') errors.push(issue('SCHOOL_ENABLED', 'invalid_config', 'School enabled must be a boolean.'));
    if (!Array.isArray(parsed.learners) || !Array.isArray(parsed.teachers)) {
      errors.push(issue('SCHOOL_LEARNERS', 'invalid_config', 'School learners and teachers must be lists.'));
    }
    if (Object.hasOwn(parsed, 'students')) errors.push(issue('SCHOOL_LEARNERS', 'legacy_key', 'School templates must use learners, not students.'));
    if (parsed.enabled === false && (parsed.learners?.length || parsed.teachers?.length)) {
      errors.push(issue('SCHOOL_ENABLED', 'disabled_values', 'Disabled School must render empty learner and teacher lists.'));
    }
    if (parsed.enabled === true && (!answers.SCHOOL_LEARNERS?.length || !answers.SCHOOL_TEACHERS?.length)) {
      errors.push(issue('SCHOOL_ENABLED', 'incomplete_config', 'Enabled School needs learners and teachers.'));
    }
    return errors;
  }
  return [];
}

function validateSchoolFile(parsed, draft = {}) {
  if (!isPlainObject(parsed)) return [issue('school', 'invalid_config', 'School config must be a mapping.')];
  const errors = [];
  const hasLearners = Object.hasOwn(parsed, 'learners');
  const hasStudents = Object.hasOwn(parsed, 'students');
  for (const [key, field] of [['learners', 'SCHOOL_LEARNERS'], ['students', 'SCHOOL_LEARNERS'], ['teachers', 'SCHOOL_TEACHERS']]) {
    if (Object.hasOwn(parsed, key) && (!Array.isArray(parsed[key]) || parsed[key].some((id) => typeof id !== 'string'))) {
      errors.push(issue(field, 'invalid_config', `School ${key} must be a list of usernames.`));
    }
  }
  if (hasLearners && hasStudents && Array.isArray(parsed.learners) && Array.isArray(parsed.students)
      && JSON.stringify(parsed.learners) !== JSON.stringify(parsed.students)) {
    errors.push(issue('SCHOOL_LEARNERS', 'conflicting_learner_keys', 'School learners and legacy students have different values.'));
  }
  if (Object.hasOwn(parsed, 'enabled') && typeof parsed.enabled !== 'boolean') {
    errors.push(issue('SCHOOL_ENABLED', 'invalid_config', 'School enabled must be a boolean.'));
  }
  const learners = hasLearners ? parsed.learners : parsed.students;
  if (parsed.enabled === false && (learners?.length || parsed.teachers?.length)) {
    errors.push(issue('SCHOOL_ENABLED', 'disabled_values', 'Disabled School must have empty learner and teacher lists.'));
  }
  if (parsed.enabled === true && (!learners?.length || !parsed.teachers?.length)) {
    errors.push(issue('SCHOOL_ENABLED', 'incomplete_config', 'Enabled School needs learners and teachers.'));
  }
  const roster = Array.isArray(draft.roster) ? draft.roster : [];
  const people = new Map(roster.map((person) => [person?.username, person]));
  for (const [ids, field, authority] of [[learners, 'SCHOOL_LEARNERS', false], [parsed.teachers, 'SCHOOL_TEACHERS', true]]) {
    if (!Array.isArray(ids)) continue;
    if (new Set(ids).size !== ids.length) errors.push(issue(field, 'duplicate_person', `School ${authority ? 'teachers' : 'learners'} contains a duplicate person.`));
    if (roster.length) {
      if (ids.some((username) => !people.has(username))) errors.push(issue(field, 'invalid_person', `School ${authority ? 'teachers' : 'learners'} contains a person outside the roster.`));
      if (authority && ids.some((username) => !isEligibleAuthority(people.get(username)))) {
        errors.push(issue(field, 'ineligible_authority', 'School teachers must be eligible adults.'));
      }
    }
  }
  return errors;
}

function inactiveValue(question) {
  if (question.kind === 'people' || question.kind === 'group') return [];
  if (question.kind === 'yes-no') return false;
  return question.default ?? '';
}

function encodeYamlValue(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean' || typeof value === 'number' || value === null) return String(value);
  if (Array.isArray(value)) return `[${value.map((item) => JSON.stringify(item)).join(', ')}]`;
  return yaml.dump(value, { noRefs: true, lineWidth: -1 }).trimEnd();
}

function titleCase(value) { return value.replace(/[-_]/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()); }
function isPlainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function issue(field, code, message) { return { field, code, message }; }
const OMIT = Symbol('omit');
