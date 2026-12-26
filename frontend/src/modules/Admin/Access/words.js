// The Access view's vocabulary: one word for each thing, and the words that
// must not come back. Pages take their nouns, verbs and headings from here, so
// drift is a failing spec (words.test.jsx) and not a review comment.

/** The seven things a page exists for: the word for one, and for the list. */
export const KIND = {
  person: { one: 'Person', many: 'People' },
  screen: { one: 'Screen', many: 'Screens' },
  service: { one: 'Service', many: 'Services' },
  role: { one: 'Role', many: 'Roles' },
  permission: { one: 'Permission', many: 'Permissions' },
  operation: { one: 'API', many: 'APIs' },
  view: { one: 'View', many: 'Views' },
};

/** What an entry point is, by how it is reached. Everything that is not a page of the browser sits with the APIs. */
export const CHANNEL = { http: 'API', spa: 'View', ws: 'Live topic', cli: 'Command', job: 'Scheduled job' };
export const CHANNEL_MANY = { http: 'APIs', spa: 'Views', ws: 'Live topics', cli: 'Commands', job: 'Scheduled jobs' };

/** A person's place in the household. Not a role: it is changed by the owner, on the person. */
export const PLACE = { owner: 'Owner', admin: 'Administrator', member: 'Member' };
export const A_PLACE = { owner: 'the owner', admin: 'an administrator', member: 'a member' };

/** The only headings an entity page may use, in the order they appear. */
export const HEADING = {
  arrives: 'Gets access through',
  madeOf: 'Made of',
  needs: 'Needs',
  canUse: 'Can use',
  gives: 'Gives',
  opens: 'Opens',
  rolesGive: 'Roles that give it',
  whoCanUse: 'Who can use it',
  whoHas: 'Who has it',
  warnings: 'Warnings',
  changes: 'Changes',
};
export const HEADING_ORDER = [HEADING.arrives, HEADING.madeOf, HEADING.needs, HEADING.canUse, HEADING.gives, HEADING.opens,
  HEADING.rolesGive, HEADING.whoCanUse, HEADING.whoHas, HEADING.warnings, HEADING.changes];

/** The editing verbs. Nothing else commits, and nothing else leaves an edit. */
export const VERB = { edit: 'Edit', review: 'Review', publish: 'Publish', cancel: 'Cancel', restore: 'Restore', handOver: 'Hand over' };

/** What a screen's area lets people do on it. */
export const AREA_LEVEL = { look: 'look', use: 'use' };
export const areaLevel = act => (act ? AREA_LEVEL.use : AREA_LEVEL.look);

/** The other fixed words. */
export const WORD = {
  app: 'App', apps: 'Apps', wholeApps: 'Whole apps', domain: 'Domain',
  personalSetting: 'Personal setting', personalSettings: 'Personal settings',
  callList: 'Call list', notCovered: 'Not covered', oldChecks: 'the old checks',
  inForce: 'in force today', fromEnforce: 'from Enforce on',
  setInCode: 'Set in code', comesWithPlace: 'comes with the place',
};

/**
 * What a warning is, by what would stop it: the four classes the Warnings page
 * is made of, in the order they are worth reading.
 */
export const WARNING_CLASS = {
  real_refusal: { word: 'Would be refused', means: 'Somebody asked for something the saved policy does not give them. Give the access, or accept the refusal.' },
  wrong_declaration: { word: 'Wrong declaration', means: 'The contract says the wrong thing about an API. The fix is in its contract, not in anybody’s access.' },
  identity_missing: { word: 'Not identified', means: 'The request came with nothing that says who or what sent it. The fix is in how it signs in or pairs.' },
  noise: { word: 'Noise', means: 'Probes and strays. Nothing to fix.' },
};
export const WARNING_CLASS_ORDER = ['real_refusal', 'wrong_declaration', 'identity_missing', 'noise'];

/** What a request met, in two or three words. */
export const ACCESS_STATE = { protected: null, public: 'open to anyone', refused: 'refused for everyone', invalid: 'contract error' };

/**
 * Words that must not appear on screen anywhere in the Access view. The spec
 * tests every page fixture's text, and the visible strings of every source
 * file, against each of these.
 */
export const DEAD_WORDS = [
  /\boperations?\b/i, /\bholders?\b/i, /Held by/, /\bcallers?\b/i, /Who can (call|open)/, /UI views?/, /Shared screens?/i,
  /Paired screens/, /\bdevices?\b/i, /Background services?/, /Whole services?/i, /whole.service/i, /personal grants?/i, /\bexceptions?\b/i,
  /Personal allow and deny/, /\bjudg(e|es|ed|ing)\b/i, /Not checked/, /not judged/i, /cannot speak for/, /could not speak for/,
  /Assigned Roles/, /member list/i, /\bmembership\b/i, /today.s checks/i, /turn(ed|s)? away/, /Save areas/, /Go back to this/,
  /Review changes/, /Named in the role/, /By default or selection/, /Needed by/, /Granted by/, /\bmay (view|act)\b/, /view and act/,
];
