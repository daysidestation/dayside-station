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

// ---- Copy ---------------------------------------------------------------------
// What the pages say beyond the fixed words above. A page written since the
// vocabulary was fixed keeps no sentence of its own: it takes each one from
// here, and words.test.jsx fails on a new visible string anywhere else.

/** A count with what it counts: "1 person", "3 people". */
export const counted = (count, one, many = one + 's') => `${Number(count).toLocaleString()} ${count === 1 ? one : many}`;
/** "a, b and c". */
export const andList = words => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0] ?? '');
const lowerKind = kind => KIND[kind].many.replace(/^(?!APIs)./, letter => letter.toLowerCase());

/** How long ago something was seen, from the two moments in milliseconds. */
export function sinceWords(at, now) {
  const minutes = Math.round((now - at) / 60_000);
  if (!Number.isFinite(minutes)) return null;
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} days ago`;
}

/** The index pages: People, Screens, Services, Roles. */
export const INDEX = {
  column: {
    place: 'Place', roles: 'Roles', personal: 'Personal settings', signIn: 'Sign-in',
    pairing: 'Pairing', areas: 'Areas', lastSeen: 'Last seen',
    apis: 'APIs on its call list', lastCall: 'Last call',
    kind: 'Kind', people: 'People', screens: 'Screens', patterns: 'Patterns', gives: 'Gives',
  },
  canSignIn: 'can sign in', noAccount: 'no account',
  paired: 'paired', notPaired: 'not paired', noAreas: 'no area',
  // A screen's sign-ins and a service's calls are counted by the running server, so "never" would say too much.
  notSeen: 'not since the server started',
  builtIn: 'built in', custom: 'made here', nobody: 'nobody',
  roles: count => counted(count, 'role'), permissions: count => counted(count, 'permission'),
  none: 'none', nothingMatches: 'Nothing matches.', andMore: count => ` and ${count} more`,
  filter: kind => `Filter ${lowerKind(kind)}`,
  sortBy: label => `Sort by ${label.toLowerCase()}`,
  cannotList: (kind, reason) => `${KIND[kind].many} cannot be listed: ${reason}.`,
  newRole: 'New role', system: 'System and test',
  attention: 'Needs attention', nothingNeeds: 'Nothing here needs attention.',
  summaryOf: kind => `About ${lowerKind(kind)}`,
  means: {
    person: 'Everybody in the household. A person gets access through their place, the roles they are given and their personal settings.',
    screen: 'The displays around the house. A screen is paired for areas, and each area lets people look, or look and use.',
    service: 'Programs that run without a person. Each has a call list, which is set in code and is all it can use.',
    role: 'Named sets of permissions. Three come with a person’s place; the rest were made here and are given to people.',
  },
  // Where each kind is added, when that is not here.
  made: {
    person: { text: 'People are added and invited on the Members page.', to: '/admin/household/members', link: 'Members' },
    screen: { text: 'A screen is paired on the Screens page.', to: '/admin/household/screens', link: 'Screens' },
    service: { text: 'Services and their call lists are set in code.', link: 'System and test' },
    role: { text: 'What runs without a person is given by no role.', link: 'System and test' },
  },
  state: {
    person: { owner: 'Owner', admin: 'Administrators', member: 'Members', none: 'No place', signIn: 'Can sign in', noAccount: 'No account' },
    screen: { paired: 'Paired', notPaired: 'Not paired', seen: 'Seen in the last day' },
    service: { seen: 'Called since the server started', quiet: 'Not called since then' },
    role: { builtIn: 'Come with a place', custom: 'Made here', held: 'In use' },
  },
  needs: {
    personal: names => `${names.length === 1 ? 'Has' : 'Have'} personal settings`,
    noAccount: names => `${names.length === 1 ? 'Has' : 'Have'} no account, so can use nothing`,
    notPaired: names => `${names.length === 1 ? 'Is' : 'Are'} not paired, so ${names.length === 1 ? 'opens' : 'open'} nothing`,
    notCalled: names => `${names.length === 1 ? 'Has' : 'Have'} not called since the server started`,
    nobodyHas: () => 'Given to nobody and to no screen',
    noPattern: names => `${names.length === 1 ? 'Holds' : 'Hold'} nothing yet`,
  },
};

/** The trees: Permissions, APIs, Views, and the page of a branch. */
export const TREE = {
  expandAll: 'Expand all', collapseAll: 'Collapse all', expandGroups: 'Expand groups',
  filter: what => `Filter ${what}`,
  typeOfApi: 'Type of API', overHttp: 'Over HTTP',
  none: 'none', nothingMatches: query => `Nothing matches “${query}”.`,
  back: kind => `All ${KIND[kind].many.replace(/^(?!APIs)./, letter => letter.toLowerCase())}`,
  noBranch: 'There is nothing at this place in the tree. It may have been renamed.',
  kindOf: { group: 'Group', branch: 'Pattern', service: 'Service' },
  // A branch of the permissions.
  permissions: count => counted(count, 'permission'),
  sensitive: count => `${count.toLocaleString()} sensitive`, allSensitive: 'all sensitive', sensitiveWord: 'sensitive',
  sensitiveOf: (count, of) => (count === of ? 'all' : `${count.toLocaleString()} of ${of.toLocaleString()}`),
  opens: count => `opens ${counted(count, 'API or view', 'APIs and views')}`,
  contains: 'Contains',
  column: { part: 'Part', permission: 'Permission', permissions: 'Permissions', effects: 'Effects', sensitive: 'Sensitive', byDefault: 'Given by default to', whoCanUse: 'Who can use it',
    role: 'Role', holds: 'Holds', by: 'By', people: 'People', opensCount: 'APIs and views', services: 'Services', service: 'Service', apis: 'APIs', views: 'Views', needs: 'Needs the permission', api: 'API', view: 'View', distinct: 'Permissions needed' },
  noRole: 'no role', nobody: 'nobody',
  rolesThatGive: 'Roles that give it',
  rolesJob: 'A role that holds the pattern gets what is added under it later; a role that names permissions one by one does not.',
  noRoleGives: 'No role gives any of it.',
  all: count => (count === 1 ? 'it' : `all ${count.toLocaleString()}`),
  some: (held, count) => `${held.toLocaleString()} of ${count.toLocaleString()}`,
  byPattern: label => `the pattern ${label}`, oneByOne: 'named one by one', throughParent: 'through a parent role', byPlace: 'comes with the place',
  give: 'Give this to a role',
  giveJob: path => `The role will hold ${path}.*: everything here now, and what is added under it later. It opens in the role’s Edit for review; nothing is saved until you publish.`,
  giveRole: 'Role', giveOpen: 'Open in the role editor', giveNew: 'New role with this',
  giveNone: 'No role can be given this: it is kept for the owner, the administrators or the system.',
  giveParts: 'A role is given one part at a time. Open a part to give it.',
  giveUnreadable: 'Roles cannot be read with this sign-in.',
  needs: 'Permissions these need', needsJob: 'A caller with the permission may use every API here that needs it.',
  noPermission: 'no permission',
  // What stands beside a tree when nothing in it is chosen.
  about: {
    permission: 'A permission is one thing a caller may do. They are filed by app, then by the parts of their id. Every row above a permission is a pattern a role can hold.',
    operation: 'An API is one request the server answers. Each needs one permission. They are filed by app, then by service, then by path.',
    view: 'A view is one page of an app. Opening it needs one permission. They are filed by app, then by service.',
  },
  choose: 'Choose a row in the tree to see what it contains and which roles give it.',
  chooseApi: 'Choose a row in the tree to see what it contains and the permissions it needs.',
  groups: 'Groups', perGroup: { permission: 'Permissions', operation: 'APIs', view: 'Views' },
};

/** The System and test page: what runs without a person. */
export const SYSTEM = {
  title: 'System and test',
  lede: 'What runs without a person. None of it is given by a role, and none of it is changed here: it is set in code.',
  services: 'Services', servicesJob: 'Each service can use the calls on its list and nothing else.',
  jobs: 'Scheduled jobs', jobsJob: 'Run by the station on a timetable, with nobody asking.',
  roles: 'Test roles', rolesJob: 'For automated checks. They exist in test installations only and cannot be given in a household.',
  column: { service: 'Service', calls: 'Call list', job: 'Job', runsAs: 'Runs as', needs: 'Needs', role: 'Role', stands: 'Stands for', use: 'What it is for' },
  showJobs: count => `Show the ${count.toLocaleString()} jobs by name`,
  allRunAs: 'They all run as', and: 'and', allNeed: 'They all need', allNeedAfter: 'need',
  conditional: 'when its condition holds', noCalls: 'no calls', none: 'none',
  testOnly: 'test installations only',
  what: 'What runs without a person',
};

/** A person's page. */
export const PERSON = {
  // What Edit changes, against what answers today. Said once, at the top of Edit.
  editNote: (decidedBy, mode) => (decidedBy === 'policy' ? 'Edit changes the access policy, which answers for this person today. A change is in force as soon as it is published.'
    : decidedBy === 'profile' ? (mode === 'off' ? 'Edit changes the saved policy. The old checks answer for this person today, from their place and the roles on their profile, and the saved policy is not used until warnings are on.'
      : 'Edit changes the saved policy. The old checks answer for this person today, from their place and the roles on their profile: what is published here shows in warnings and refuses nothing until Enforce is on.')
      : 'It could not be read which rules answer for this person today. Edit changes the saved policy.'),
  // The server did not say which rules answer today, so the page claims neither.
  savedOnly: comes => `In the saved policy: ${comes}`,
  ownOnly: 'their own records only',
  fromParent: 'from its parent role',
  byPattern: 'by',
};

/** The role editor. */
export const ROLE_EDIT = {
  limits: 'Content limits', setLimits: 'Set limits',
  noLimits: 'None. People with the role are shown everything their permissions reach.',
  disagree: about => `The parent roles disagree about ${about.join(' and ')}. Set ${about.length > 1 ? 'them' : 'it'} under Content limits, or change the parent roles. The server refuses the role as it stands.`,
  dropped: count => `This role was changed somewhere else while Edit was open, so ${count === 1 ? 'the 1 change' : `the ${count} changes`} not yet reviewed ${count === 1 ? 'was' : 'were'} dropped. The page shows the role as it is now: make the changes again.`,
  kept: 'The policy was published while Edit was open. The changes not yet reviewed are still here.',
};

/** The History, and the Changes part of an entity's page. */
export const HISTORY = {
  title: 'History',
  lede: 'Every saved revision of the access policy and every change of owner or administrator, newest first.',
  place: 'Place', revision: number => `Revision ${number}`, current: 'current',
  earlier: count => `${count.toLocaleString()} earlier ${count === 1 ? 'one is' : 'ones are'} in the History.`,
  noneFor: {
    person: 'No saved change is recorded for this person.', role: 'No saved revision has changed this role.', screen: 'No saved change is recorded for this screen.',
    permission: 'No saved revision has changed who can use this.', operation: 'No saved revision has changed who can use this.', other: 'No saved change is recorded here.',
  },
  none: 'No revision has been saved yet.', nothingMatches: 'No saved change matches.',
  filterKind: 'Changes to', filterEntity: 'Which one', any: 'Everything', anyOf: kind => `Any ${kind}`,
  kinds: { person: 'People', role: 'Roles', screen: 'Screens', place: 'Places' },
  today: 'Today', yesterday: 'Yesterday',
  changed: 'Permissions it changed', changedNone: 'It named no permission.',
  about: 'What it changed', whoFor: count => (count ? `Access changed for ${count.toLocaleString()} ${count === 1 ? 'person' : 'people'}.` : 'Nobody’s access changed.'),
  restoreJob: number => `Restoring makes a new revision with the policy as it was at revision ${number}. It is reviewed before it is published.`,
  isCurrent: 'This is the policy in use now.',
  placeNote: 'A change of place is not a revision of the policy, so there is nothing to restore. It is changed on the person’s page.',
  choose: 'Choose a change to see what it did.',
  back: 'All changes',
  shown: (count, total) => (count === total ? `${total.toLocaleString()} ${total === 1 ? 'change' : 'changes'}` : `${count.toLocaleString()} of ${total.toLocaleString()} changes`),
};

/** The parts of a page a link can open at (`#…`). */
export const PART = { getsAccess: 'gets-access' };

/** The Access overview. */
export const OVERVIEW = {
  attention: 'Needs attention', nothing: 'Nothing needs attention.',
  recent: 'Recent changes', unpublished: 'Nothing has been published yet.',
  kinds: 'In this household',
  stepsLeft: count => (count === 1 ? '1 step left' : `${count} steps left`),
};

/** The Warnings page's "Not covered" part. */
export const WARN = {
  // Why a request would be refused, for the reasons added after the list in Refusals.jsx was written.
  reasons: {
    assignment_role_unavailable: 'the role asked for cannot be given here, or is missing',
    meeting_device_grant_required: 'allowed, but not yet given for that screen',
  },
  selfChecked: 'APIs that check for themselves', summariesRead: 'Summaries read',
  someNotCovered: 'Some more reached APIs that are not covered, so a quiet list does not vouch for them.', contractErrors: 'Contract errors',
  listUnread: 'The list of APIs could not be read just now.', listNone: 'The server did not say which they are.', loading: 'the APIs', none: 'None',
  groupUnread: group => `The APIs of ${group} could not be read just now.`,
  groupCut: count => `Only the first ${count.toLocaleString()} APIs of this group were looked through.`,
};
