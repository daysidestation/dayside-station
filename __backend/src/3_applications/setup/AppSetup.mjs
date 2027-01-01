import { canEditSetupFile } from '#shared-contracts/householdConfig.mjs';
import { SetupProblem, conflict, invalid } from '#shared-contracts/setupProblems.mjs';
import { fingerprint, isRecord } from '#system/utils/canonicalJson.mjs';

// The templates name questions by ID. The page shows these beside the question.
const MESSAGES = Object.freeze({
  required_answer: 'Answer this question.',
  required_when_enabled: 'Answer this question.',
  empty_participation: 'Choose at least one person.',
  empty_authority: 'Choose at least one person.',
  ineligible_authority: 'Choose only adults with a birth year in Members.',
  member_required: 'Choose only adults with a birth year in Members.',
  invalid_person: 'Choose people from this household.',
});

const guideSteps = new Set(['services', 'library', 'review', 'deferred', 'finished']);
const interests = new Set(['fitness', 'piano', 'school', 'books', 'artwork', 'movies', 'tv', 'sheet-music', 'music']);
function guide(record) {
  const progress = record.onboarding ?? { step: 'existing', interests: [] };
  return { ...progress, revision: fingerprint(progress) };
}

const adultIn = (year, birthyear) => Number.isInteger(birthyear) && year - birthyear > 18;

/**
 * Turns setup answers into one app's settings file.
 *
 * Setup only writes a file it wrote before, or one that does not exist. A file
 * somebody edited belongs to them from then on and is reported as `by-hand`.
 * People come from Members; setup selects them and never changes them.
 */
export class AppSetup {
  #store; #templates; #people; #activate; #clock;
  #restart = new Set();
  #tail = Promise.resolve();

  /**
   * @param {object} deps
   * @param {{ readRecord(): object, writeRecord(record: object): void, readConfig(path: string, app: string): string|null, writeConfig(path: string, content: string): void }} deps.store
   * @param {ReturnType<import('#adapters/setup/SetupTemplates.mjs').createSetupTemplates>} deps.templates
   * @param {() => Array<{ username: string, displayName: string, birthyear: number|null, guest: boolean }>} deps.people
   * @param {(app: string) => void} deps.activate rereads the app's settings in the running server
   */
  constructor({ store, templates, people, activate, clock = Date.now }) {
    this.#store = store;
    this.#templates = templates;
    this.#people = people;
    this.#activate = activate;
    this.#clock = clock;
  }

  read() {
    const record = this.#store.readRecord();
    const roster = this.#roster();
    return {
      onboarding: guide(record),
      people: roster.map(({ username, display_name: name, age_group: ageGroup }) => ({ username, name, adult: ageGroup === 'adult' })),
      restartRequired: this.#restart.size > 0,
      apps: this.#apps().map(app => {
        const { state, revision, answers } = this.#inspect(app, record);
        const suggested = this.#templates.resolve({ roster, groups: [], answers: { ...answers, [app.optIn]: true } }).answers;
        return {
          id: app.id, title: app.title, optIn: app.optIn, path: app.path, state, revision,
          restartRequired: this.#restart.has(app.id),
          questions: app.questions.map(({ id, kind, prompt, values, of, people, purpose, when, allow_empty: allowEmpty }) => ({
            id, kind, prompt, values, of, people, purpose, when, optional: allowEmpty === true,
          })),
          answers: Object.fromEntries(app.questions.map(({ id }) => [id, answers[id] ?? suggested[id]])
            .concat([[app.optIn, answers[app.optIn] === true]])),
        };
      }),
    };
  }

  /** One at a time, so two browser tabs cannot interleave their writes. */
  apply(id, input) {
    const run = this.#tail.then(() => this.#apply(id, input));
    this.#tail = run.catch(() => {});
    return run;
  }

  #apply(id, input) {
    if (id === 'onboarding') {
      const record = this.#store.readRecord();
      if (input?.revision !== guide(record).revision) conflict();
      const next = input.answers;
      if (!guideSteps.has(next?.step) || !Array.isArray(next.interests) || next.interests.length > interests.size ||
          next.interests.some(id => !interests.has(id))) invalid('answers');
      this.#store.writeRecord({ ...record, onboarding: { step: next.step, interests: [...new Set(next.interests)] } });
      return { restartRequired: false };
    }
    const app = this.#apps().find(candidate => candidate.id === id);
    if (!app) throw new SetupProblem(404, 'unknown_app', 'This app has no setup questions.');
    if (!isRecord(input) || !isRecord(input.answers)) invalid('answers');
    const known = new Set(app.questions.map(question => question.id));
    for (const key of Object.keys(input.answers)) if (!known.has(key)) invalid(key, 'This is not a question for this app.');

    const record = this.#store.readRecord();
    const { state, revision, digest } = this.#inspect(app, record);
    if (state === 'by-hand') {
      const guidance = canEditSetupFile(app.path)
        ? 'Change them in Config.'
        : 'Ask the station operator to edit the existing settings file directly.';
      throw new SetupProblem(409, 'edited_by_hand', 'These settings were edited by hand. ' + guidance);
    }
    if (input.revision !== revision) conflict();
    if (state === 'off' && input.answers[app.optIn] !== true) invalid(app.optIn, 'This app is already off.');

    const { files, issues } = this.#templates.render({ roster: this.#roster(), groups: [], answers: input.answers });
    if (issues.length) invalid(issues[0].field, MESSAGES[issues[0].code] ?? 'Check this answer.');
    const file = files.find(candidate => candidate.path === app.path);
    const next = fingerprint(file.content);
    // The record goes first and names both versions, so a stop between the two
    // writes leaves a file setup still recognizes and can finish.
    this.#store.writeRecord({
      ...record,
      apps: { ...record.apps, [id]: { sha256: next, previous: digest, answers: input.answers } },
    });
    this.#store.writeConfig(app.path, file.content);
    this.#activate(id);
    if (file.restartRequired) this.#restart.add(id);
    return { restartRequired: file.restartRequired };
  }

  #apps() {
    const paths = new Map(this.#templates.inventory().filter(file => !file.seedOnly).map(file => [file.app, file.path]));
    return this.#templates.sections().filter(section => section.optIn).map(section => ({
      ...section, path: paths.get(section.id),
      // Main has no household groups to choose from.
      questions: section.questions.filter(question => question.kind !== 'group'),
    }));
  }

  #inspect(app, record) {
    const entry = Object.hasOwn(record.apps, app.id) ? record.apps[app.id] : null;
    const raw = this.#store.readConfig(app.path, app.id);
    const digest = raw === null ? null : fingerprint(raw);
    let state;
    if (raw === null) state = entry ? 'unfinished' : 'off';
    else if (entry?.sha256 === digest) state = entry.answers[app.optIn] === true ? 'on' : 'off';
    else state = entry && entry.previous === digest ? 'unfinished' : 'by-hand';
    return { state, entry, digest, answers: entry?.answers ?? {}, revision: fingerprint({ digest, entry }) };
  }

  #roster() {
    const year = new Date(this.#clock()).getUTCFullYear();
    return this.#people().map(({ username, displayName, birthyear, guest }) => {
      const adult = adultIn(year, birthyear);
      return {
        username, display_name: displayName, roles: [guest ? 'guest' : 'member'],
        age_group: adult ? 'adult' : Number.isInteger(birthyear) ? 'child' : 'unknown',
        managed: Number.isInteger(birthyear) && !adult,
      };
    });
  }
}
