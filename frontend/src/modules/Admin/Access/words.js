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
  alsoNeededFor: 'Also needed for',
  rolesGive: 'Roles that give it',
  whoCanUse: 'Who can use it',
  whoHas: 'Who has it',
  warnings: 'Warnings',
  changes: 'Changes',
};
export const HEADING_ORDER = [HEADING.arrives, HEADING.madeOf, HEADING.needs, HEADING.canUse, HEADING.gives, HEADING.opens,
  HEADING.alsoNeededFor, HEADING.rolesGive, HEADING.whoCanUse, HEADING.whoHas, HEADING.warnings, HEADING.changes];

/** The editing verbs. Nothing else commits, and nothing else leaves an edit. */
export const VERB = { edit: 'Edit', review: 'Review', publish: 'Publish', cancel: 'Cancel', restore: 'Restore', handOver: 'Hand over' };

/** What a screen's area lets people do on it. */
export const AREA_LEVEL = { look: 'look', use: 'use' };
export const areaLevel = act => (act ? AREA_LEVEL.use : AREA_LEVEL.look);

/** The other fixed words. */
export const WORD = {
  callList: 'Call list', notCovered: 'Not covered', oldChecks: 'the old checks',
  inForce: 'in force today',
  setInCode: 'Set in code', comesWithPlace: 'comes with the place',
};
/** What a role or setting in the saved policy does now, while the older checks still answer. Where the mode is not known, only what is sure. */
export const savedNow = mode => [{ warn: 'Warnings count it now.', off: 'It is not used while the station is in Off.' }[mode], 'It is enforced only when Enforce is on.'].filter(Boolean).join(' ');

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
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
  if (minutes < 48 * 60) return 'a day ago';
  return `${Math.round(minutes / 1440)} days ago`;
}

const MOMENT = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const MOMENT_YEAR = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/**
 * A moment, the one way every Access page writes it: day, month and the time on a 24-hour clock, with the year only
 * when it is not this one. A recent moment is written with `sinceWords` and keeps this as what hovering shows.
 */
export function momentWords(at, now = Date.now()) {
  const moment = typeof at === 'string' ? Date.parse(at) : Number(at);
  if (at == null || !Number.isFinite(moment)) return null;
  return (new Date(moment).getFullYear() === new Date(now).getFullYear() ? MOMENT : MOMENT_YEAR).format(moment);
}
/** A moment as a list writes it: how long ago when it was within the week, the date and time when it was not. */
export function recentWords(at, now = Date.now()) {
  const moment = typeof at === 'string' ? Date.parse(at) : Number(at);
  if (at == null || !Number.isFinite(moment)) return null;
  return now - moment < 7 * 86_400_000 && now >= moment ? sinceWords(moment, now) : momentWords(moment, now);
}

/** The index pages: People, Screens, Services, Roles. */
export const INDEX = {
  column: {
    place: 'Place', roles: 'Roles', personal: 'Personal settings', signIn: 'Sign-in',
    pairing: 'Pairing', areas: 'Areas', lastSeen: 'Last seen',
    apis: 'APIs on its call list', calls: 'Call list', lastCall: 'Last call',
    kind: 'Kind', people: 'People', screens: 'Screens', patterns: 'Patterns', gives: 'Gives',
  },
  canSignIn: 'can sign in', noAccount: 'no account',
  paired: 'paired', notPaired: 'not paired', noAreas: 'no area',
  // A screen's sign-ins and a service's calls are counted by the running server, so "never" would say too much.
  notSeen: 'not since the server started',
  builtIn: 'built in', custom: 'custom',
  roles: count => counted(count, 'role'), permissions: count => counted(count, 'permission'),
  nothingMatches: 'Nothing matches.', andMore: count => ` and ${count} more`,
  filter: kind => `Filter ${lowerKind(kind)}`,
  sortBy: label => `Sort by ${label.toLowerCase()}`,
  cannotList: (kind, reason) => `${KIND[kind].many} cannot be listed: ${reason}.`,
  // Which screens each area is open on: the other way round from the table above it.
  areas: { title: 'By area', job: 'Which screens each area is open on, and what people may do there.', area: 'Area', use: 'Look and use', look: 'Look only', nowhere: 'on no screen' },
  edit: name => `Edit ${name}`,
  attention: 'Needs attention', nothingNeeds: 'Nothing here needs attention.',
  summaryOf: kind => `About ${lowerKind(kind)}`,
  means: {
    person: 'Everybody in the household. A person gets access through their place, the roles they are given and their personal settings.',
    screen: 'The displays around the house. A screen is paired for areas, and each area lets people look, or look and use.',
    service: 'Programs that run without a person. Each has a call list, which is set in code and is all it can use.',
    role: 'Named sets of permissions. Three come with a person’s place; the rest are custom: made in this household and given to people.',
  },
  // Where each kind is added, when that is not here.
  made: {
    person: { text: 'People are added and invited on the Members page.', to: '/admin/household/members', link: 'Members' },
    screen: { text: 'A screen is paired on the Screens page.', to: '/admin/household/screens', link: 'Screens' },
    service: { text: 'Call lists are set in code. The scheduled jobs and the test roles are on', link: 'System and test' },
    role: { text: 'What runs without a person is given by no role.', link: 'System and test' },
  },
  state: {
    person: { owner: 'Owner', admin: 'Administrators', member: 'Members', none: 'No place', signIn: 'Can sign in', noAccount: 'No account' },
    screen: { paired: 'Paired', notPaired: 'Not paired', seen: 'Seen in the last day' },
    service: { seen: 'Called since the server started', quiet: 'Not called since then' },
    role: { builtIn: 'Come with a place', custom: 'Custom', held: 'In use' },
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
  toggle: (label, open) => (open ? 'Collapse ' : 'Expand ') + label,
  expandAll: 'Expand all', collapseAll: 'Collapse all', expandGroups: 'Expand groups',
  filter: what => `Filter ${what}`,
  typeOfApi: 'Type of API', overHttp: 'Over HTTP',
  nothingMatches: query => `Nothing matches “${query}”.`,
  // What a filter that found nothing could be given instead.
  tryFor: { permission: 'Try part of an id, an app, an effect or a role.', operation: 'Try part of a path, an id or a permission.', anything: 'Try part of a name, an id, a path or a permission.' },
  back: kind => `All ${KIND[kind].many.replace(/^(?!APIs)./, letter => letter.toLowerCase())}`,
  noBranch: 'There is nothing at this place in the tree. It may have been renamed.',
  kindOf: { group: 'Group', branch: 'Pattern', service: 'Service' },
  // A branch of the permissions.
  permissions: count => counted(count, 'permission'),
  sensitive: count => `${count.toLocaleString()} sensitive`, allSensitive: 'all sensitive', sensitiveWord: 'sensitive',
  sensitiveOf: (count, of) => (count === of ? 'all' : `${count.toLocaleString()} of ${of.toLocaleString()}`),
  opens: count => `opens ${counted(count, 'API or view', 'APIs and views')}`,
  contains: 'Contains',
  column: { part: 'Part', permission: 'Permission', permissions: 'Permissions', effects: 'Effects', sensitive: 'Sensitive', whoCanUse: 'Who can use it',
    role: 'Role', holds: 'Holds', by: 'By', people: 'People', opensCount: 'APIs and views', services: 'Services', service: 'Service', apis: 'APIs', views: 'Views', needs: 'Needs the permission', api: 'API', view: 'View', distinct: 'Permissions needed' },
  noRole: 'no role',
  rolesThatGive: 'Roles that give it',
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
  needs: 'Permissions these need', needsJob: 'Whoever has the permission can use every API here that needs it.',
  noPermission: 'no permission',
  // What stands beside a tree when nothing in it is chosen.
  about: {
    permission: 'A permission is one thing a person, screen or service may do. They are filed by group, then by the parts of their id. Every row above a permission is a pattern a role can hold.',
    operation: 'An API is one request the server answers. Each needs one permission. They are filed by group, then by service, then by path.',
    view: 'A view is one page of an app. Opening it needs one permission. They are filed by group, then by service.',
  },
  choose: 'Choose a row in the tree to see what it contains and which roles give it.',
  chooseApi: 'Choose a row in the tree to see what it contains and the permissions it needs.',
  groups: 'Groups', perGroup: { permission: 'Permissions', operation: 'APIs', view: 'Views' },
  // What a tree of APIs or views can be narrowed to: how each is protected.
  show: 'Show', showAll: what => `All ${what}`,
  shown: { open: 'Open to anyone', refused: 'Refused for everyone', uncovered: 'Not covered' },
  shownMeans: {
    open: 'Answered with no sign-in and no permission. Anybody who can reach the station can use these.',
    refused: 'Declared without a permission the station knows, so Enforce refuses them for everyone.',
    uncovered: 'These check for themselves, so warnings cannot vouch for them.',
  },
  shownNone: { open: 'Nothing here is open to anyone.', refused: 'Nothing here is refused for everyone.', uncovered: 'Everything here is covered by warnings.' },
  shownCount: (count, what) => `${count.toLocaleString()} ${what}`,
  shownIn: place => `in ${place}`,
  counting: 'counting', incomplete: 'Incomplete list',
  // The trees themselves: what each row counts, and what stands above and under the rows.
  noun: Object.fromEntries(Object.keys(CHANNEL).map(key => [key, [CHANNEL[key], CHANNEL_MANY[key]].map(word => word.replace(/^(?!API)./, letter => letter.toLowerCase()))])),
  figure: { permissions: count => (count === 1 ? 'permission' : 'permissions'), opens: count => (count === 1 ? 'API or view' : 'APIs and views') },
  place: { owner: 'Owner', admin: 'Admin', member: 'Member' },
  noPeople: 'no people',
  matchIn: (shown, total, groups) => `${shown.toLocaleString()} of ${total.toLocaleString()} permissions match, in ${counted(groups, 'group')}`,
  allIn: (total, groups) => `${total.toLocaleString()} permissions in ${counted(groups, 'group')}`,
  countIn: (count, [one, many], matching, groups) => `${count.toLocaleString()} ${count === 1 ? one : many}${matching ? ' match' : ''}, in ${counted(groups, 'group')}`,
  unknownWhy: (what, reason) => `${what === 'people' ? 'People who can use each permission' : 'Screens that can use each permission'} show “?” because ${reason}.`,
  thisService: 'This service', theList: channel => channel === 'http' ? 'The API list' : channel === 'spa' ? 'The view list' : 'The list',
  reading: label => `Reading ${label}…`,
  firstListed: (count, total) => `The first ${count.toLocaleString()} of ${total.toLocaleString()} are listed. Filter to see the rest.`,
  whoCount: 'Who can use it',
};

/** The System and test page: what runs without a person. */
export const SYSTEM = {
  title: 'System and test',
  lede: 'What runs on a timetable or only in a test installation. None of it is given by a role, and none of it is changed here: it is set in code.',
  servicesAt: 'The services and their call lists are on the', services: 'Services', pageEnd: 'page.',
  jobs: 'Scheduled jobs', jobsJob: 'Run by the station on a timetable, with nobody asking.',
  roles: 'Test roles', rolesJob: 'For automated checks. They exist in test installations only and cannot be given in a household.',
  column: { service: 'Service', calls: 'Call list', job: 'Job', runsAs: 'Runs as', needs: 'Needs', role: 'Role', stands: 'Stands for', use: 'What it is for' },
  showJobs: count => `Show the ${count.toLocaleString()} jobs by name`,
  allRunAs: 'They all run as', and: 'and', allNeed: 'They all need', allNeedAfter: 'need',
  conditional: 'when its condition holds',
  what: 'What runs without a person',
  enforce: 'What Enforce still needs',
};

/** A person's page. */
export const PERSON = {
  // What Edit changes, against what answers today. Said once, at the top of Edit.
  // The mode is explained in one place, the Overview, which the bar's mode opens: here it is a link.
  editNote: decidedBy => (decidedBy === 'policy' ? 'Edit changes the access policy. A change is in force as soon as it is published.'
    : decidedBy === 'profile' ? 'Edit changes the saved policy, which is not in force for this person yet.'
      : 'It could not be read which rules answer for this person today. Edit changes the saved policy.'),
  modeLink: 'What the mode means',
  // The server did not say which rules answer today, so the page claims neither.
  savedOnly: comes => `In the saved policy: ${comes}`,
  ownOnly: 'their own records only',
  fromParent: 'from its parent role',
  byPattern: 'by',
  // Which rules answer today, said once above the rows.
  decides: (decidedBy, mode) => (decidedBy === 'policy' ? 'The access policy answers for this person today: their place, their roles and their personal settings.'
    : decidedBy !== 'profile' ? PERSON.unreadRules
      : mode === 'warn' ? 'The old checks answer for this person today, from their place and the roles on their profile. The roles and personal settings below are the saved policy: warnings use them, and they refuse nothing until Enforce is on.'
        : mode === 'off' ? 'The old checks answer for this person today, from their place and the roles on their profile. The roles and personal settings below are the saved policy, which is not used until warnings are on.'
          : 'The old checks answer for this person today, from their place and the roles on their profile.'),
  unreadRules: 'It could not be read which rules answer for this person today.',
  // The rows of "Gets access through".
  place: 'Place', personal: 'Personal', profileRoles: 'Profile roles',
  profileUnread: 'the profile could not be read', readByOld: `read by ${WORD.oldChecks};`, editedOnMembers: 'edited on the Members page',
  through: { assignment: 'given in the access policy', idle: 'given in the access policy, and not in force: this person cannot use it as things stand' },
  throughRole: 'through role', throughARole: 'through a role', throughGroup: 'through the group',
  onlyOn: resource => `only on ${resource.type} ${resource.id}`,
  access: { allowed: 'Allowed', conditional: 'Allowed when signed in', denied: 'Not allowed', unavailable: 'Not available to them' },
  bySetting: 'by the personal setting', noRoleGives: 'no role gives it',
  whateverRoles: 'whatever their roles give',
  setTo: effect => `${effect === 'deny' ? 'denied' : 'allowed'}, ${PERSON.whateverRoles}`,
  nothing: 'No role and no personal setting.',
  // In Edit.
  cannotGive: {
    noAccount: 'This person has no account, so a role would give them nothing.',
    notAdult: 'Roles are given to adults who can sign in. This person’s access comes from their place in the household.',
    self: 'This is the sign-in you are using. An administrator cannot give themself a role; another administrator can.',
  },
  roleToGive: 'Role to give', giveRole: 'Give a role', noOtherRole: 'No other role to give',
  roleEmpty: name => `${name} (gives no permission yet)`, roleBound: name => `${name} (bound to one machine)`,
  boundNote: 'A role with a permission bound to one machine cannot be given yet.',
  removeRole: id => `Remove role ${id}`, leaveGroup: 'Leave group', leaveGroupFor: (group, role) => `Leave group ${group}, which gives role ${role}`,
  setting: { inherit: 'Follow roles', allow: 'Allow', deny: 'Deny' },
  settingFor: permission => `Personal setting for ${permission}`,
  giveSetting: 'Give a personal setting',
  canTake: count => `${count.toLocaleString()} permissions can take one; all follow this person’s roles`,
  settingLimits: 'A personal allow or deny can be set only for another adult who can sign in, and only for the money permissions that are plain reads.',
};

/** The role editor. */
export const ROLE_EDIT = {
  duplicate: 'Duplicate', limits: 'Content limits', setLimits: 'Set limits',
  noLimits: 'None. People with the role are shown everything their permissions reach.',
  disagree: about => `The parent roles disagree about ${about.join(' and ')}. Set ${about.length > 1 ? 'them' : 'it'} under Content limits, or change the parent roles. The server refuses the role as it stands.`,
  dropped: count => `This role was changed somewhere else while Edit was open, so ${count === 1 ? 'the 1 change' : `the ${count} changes`} not yet reviewed ${count === 1 ? 'was' : 'were'} dropped. The page shows the role as it is now: make the changes again.`,
  kept: 'The policy was published while Edit was open. The changes not yet reviewed are still here.',
  // Why a role cannot be retired yet.
  retireGroup: group => `The group ${group} is given this role. Take it away under “${HEADING.madeOf}” first.`,
  retireGiven: { before: 'This role is given to', after: count => `Take it away on ${count === 1 ? 'that person’s page' : 'each person’s page'} first.` },
  retireChild: name => `The role ${name} inherits from this one. Change its parent roles first.`,
  // Why a draft cannot be reviewed yet.
  needsName: 'Give the role a name.', disagreeShort: about => `The parent roles disagree about ${andList(about)}.`,
  newRole: 'New role', aNewRole: 'A new role',
  newJob: 'Save the role, then assign it from a person’s page.',
  name: 'Name', idWillBe: 'Its ID will be', idStays: ' and never changes.', idFromName: 'The ID is made from the name.',
  parents: 'Parent roles', parentsJob: 'The role also gets everything these roles give.',
  // What the role holds, and the picker.
  holds: 'Holds', later: 'and whatever is added under it later', onePermission: 'that one permission',
  stuck: count => `${count === 1 ? 'One permission named here can' : `${count.toLocaleString()} permissions named here can`} no longer be named in a role:`,
  removeStuck: count => (count === 1 ? 'Remove it' : 'Remove them'),
  nothingYet: 'Nothing yet. Tick a group, a row under it or one permission below.',
  readsOnly: 'Reads only', readsOnlyFor: pattern => `Reads only, for ${pattern}`, stopHolding: label => `Stop holding ${label}`,
  byName: count => `${counted(count, 'permission')} by name`, nothingLater: 'nothing is added later',
  coversToday: 'Covers today',
  coversJob: 'A tick holds everything under that row, and whatever is declared there later. A permission with no box is held only that way.',
  clearBranchFilter: 'Clear the filter to change a whole branch.',
  nonePickable: 'No permission can be put in a role from this sign-in.',
  fromRole: name => `from ${name}`,
  everythingIn: label => `Everything in ${label}`, named: 'named', held: 'held', neverThroughRole: 'never through a role',
  heldOf: (held, total) => `${counted(held, 'permission')} held, of ${total.toLocaleString()} listed`,
  // A pattern as people read it.
  ordinaryOnly: 'ordinary only', noted: (pattern, notes) => `${pattern} (${notes.join('; ')})`,
  // Content limits.
  limitsNotApplied: 'Content limits are saved with the role and hide nothing yet. They apply once Enforce is on, and warnings do not look at them.',
  limitsJob: 'Permissions decide which apps a person can use. These decide which films, shows and photos those apps show them. Leave it empty for no limit.',
  limitsFrom: 'From', limitsReplace: 'A limit set here replaces the parent’s. Tags always hidden add up.',
  lift: 'Lift the limits from parent roles',
  liftJob: 'People with the role are shown everything their permissions reach, apart from tags that are always hidden.',
  rating: 'Highest rating', ratingJob: 'Films and television above it are hidden, and so is anything unrated.', anyRating: 'Any rating',
  limitWord: { unrestricted: 'whether limits are lifted', maxRating: 'the highest rating', libraries: 'the libraries', labels: 'the tags shown', people: 'the people in photos', items: 'the items always allowed' },
  // How the household's own words for a limit begin, by the limit each is about. The last limit, `items`, is what is left.
  limitStarts: [['Lifts', 'unrestricted'], ['Rated', 'maxRating'], ['Always hide', 'blockLabels'], ['Show only items', 'labels'], ['Show only these', 'libraries'], ['Show only photos', 'people']],
  limitFrom: { both: 'set on this role, with those of its parent roles', own: 'set on this role', parent: 'from a parent role' },
  noLimit: 'No limit.',
  // A whole-app selection of the older kind, as a sentence.
  effect: { read: 'reads', write: 'writes', execute: 'runs things' }, anyEffect: 'does anything ordinary', noEffect: 'does nothing',
  selection: (service, does, later) => `Everything in ${service} that ${does}${later ? ', and whatever is added there later.' : ', as it stood when chosen. Nothing is added later.'}`,
};

/** The History, and the Changes part of an entity's page. */
export const HISTORY = {
  title: 'History',
  place: 'Place', revision: number => `Revision ${number}`, current: 'current',
  earlier: count => `${count.toLocaleString()} earlier ${count === 1 ? 'one is' : 'ones are'} in the History.`,
  noneFor: {
    group: 'No saved revision has changed this group.',
    person: 'No saved change is recorded for this person.', role: 'No saved revision has changed this role.', screen: 'No saved change is recorded for this screen.',
    permission: 'No saved revision has changed who can use this.', operation: 'No saved revision has changed who can use this.', other: 'No saved change is recorded here.',
  },
  none: 'No revision has been saved yet.', nothingMatches: 'No saved change matches.',
  filterKind: 'Changes to', filterEntity: 'Which one', any: 'Everything', anyOf: kind => `Any ${kind}`,
  today: 'Today', yesterday: 'Yesterday',
  changed: 'Permissions it changed', changedNone: 'It named no permission.',
  about: 'What it changed', whoFor: count => (count ? `Access changed for ${count.toLocaleString()} ${count === 1 ? 'person' : 'people'}.` : 'Nobody’s access changed.'),
  restoreJob: number => `Restoring makes a new revision with the policy as it was at revision ${number}. It is reviewed before it is published.`,
  isCurrent: 'This is the policy in use now.',
  placeNote: 'A change of place is not a revision of the policy, so there is nothing to restore. It is changed on the person’s page.',
  back: 'All changes',
  shown: (count, total) => (count === total ? `${total.toLocaleString()} ${total === 1 ? 'change' : 'changes'}` : `${count.toLocaleString()} of ${total.toLocaleString()} changes`),
  // What one saved change was, where the server did not send its own sentence. `notes` is keyed by the note the server saved.
  notes: { 'seeded from profiles and declared defaults': 'Saved when Warn was switched on, from the member profiles and each permission’s default roles.' },
  handedOver: (actor, person) => `Ownership handed over from ${actor} to ${person}`,
  placeMade: (person, place, actor) => `${person} made ${A_PLACE[place]} by ${actor}`,
  notMade: what => `${what}: started, and not made. Nothing changed.`,
  notClean: what => `${what}. It did not finish cleanly: open both people and check their place.`,
  authorized: 'A change was authorized here. No revision was recorded with it.',
  restored: number => `Restored revision ${number}.`,
  changedFor: count => `Changed access for ${counted(count, 'person', 'people')}.`,
  changedNobody: 'Changed the policy. Nobody’s access changed.',
};

/** The parts of a page a link can open at (`#…`). */
export const PART = { getsAccess: 'gets-access' };

/** The Access overview. */
export const OVERVIEW = {
  attention: 'Needs attention', nothing: 'Nothing needs attention.',
  recent: 'Recent changes', unpublished: 'Nothing has been published yet.',
  kinds: 'In this household',
  title: 'Access',
  // What needs somebody next: each a line that opens the page behind it, some with a note.
  need: {
    noPolicy: 'No policy is saved yet', noPolicyNote: 'warnings use a proposed one until one is saved',
    unread: 'The warning log could not be read', unreadNote: 'so what Enforce would refuse is not known',
    lastDay: 'last 24 hours',
    issue: 'Issue', count: 'Count', dash: '—', waiting: 'Reading the warning log…',
    refused: 'Requests Enforce would refuse',
    unidentified: 'Requests that did not say who or what sent them',
    selfChecked: 'APIs that check for themselves',
    noRule: 'APIs with no reviewed rule',
    contracts: 'Apps with contract errors',
    unpaired: 'Unpaired screens',
  },
};

const BROKE = count => `Warnings broke on ${counted(count, 'request')}, which ${count === 1 ? 'was' : 'were'} not checked.`;

/** The Warnings page's "Not covered" part. */
export const WARN = {
  // Why a request would be refused, for the reasons added after the list in Refusals.jsx was written.
  reasons: {
    assignment_role_unavailable: 'the role asked for cannot be given here, or is missing',
    meeting_device_grant_required: 'allowed, but not yet given for that screen',
  },
  selfChecked: 'APIs that check for themselves',
  selfCheckedMeans: 'Each has a permission in its contract. What it also asks for is proof only its own code can check, such as a pairing code, a signed request from a screen or phone, or a provider\u2019s challenge, so warnings cannot vouch for it.',
  someNotCovered: 'Some of them had no separate decision from Warn, so a quiet list does not vouch for those.', contractErrors: 'Contract errors',
  // The filters of the Warnings page: who asked, which API, which class.
  filter: { who: 'Who asked', api: 'API', kind: 'Class', anybody: 'Anybody', anyApi: 'Any API', anyClass: 'Any class', clear: 'Clear filters', label: 'Filter warnings' },
  whoWord: { anonymous: 'Nobody signed in', program: 'Something outside the house’s pages' },
  filtered: (requests, warnings) => `${counted(requests, 'request')} in ${counted(warnings, 'warning')} match.`,
  filteredNone: 'No warning matches these filters in this period.',
  // What is counted and cannot be listed: said in a sentence, never as a bare figure, with what its list would take.
  // Figures that open a list of APIs, where the server gives the list.
  noRule: 'APIs with no reviewed rule', undeclared: 'APIs missing from the contracts', alreadyRefused: 'Already refused by a route', failed: 'Warnings broke on',
  undeclaredNone: 'No API is missing from the contracts.',
  alreadyRefusedMeans: 'Answered 400 or above by the route itself, so warnings did not check them.',
  moreApis: count => `${counted(count, 'more API is', 'more APIs are')} not listed.`,
  unlisted: count => `${counted(count, 'more request is', 'more requests are')} not in this list: on an API past the 100 it holds, counted before the log kept which API, or not sent over HTTP.`,
  figureOf: (label, count) => `${label}: ${Number(count).toLocaleString()}`,
  noPage: 'no page',
  gap: {
    noRuleNone: 'Every API has a reviewed rule.',
    noRule: count => `${counted(count, 'API has', 'APIs have')} no reviewed rule. The server counts them when it starts and keeps no list of them.`,
    noRuleUnknown: reason => `How many APIs have no reviewed rule is not known: ${reason}.`,
    undeclaredCount: count => `${counted(count, 'API is', 'APIs are')} missing from the contracts. The server did not say which.`,
    contractErrors: count => `${counted(count, 'API has', 'APIs have')} a contract error. The server did not say in which contract.`,
    undeclaredUnknown: reason => `How many APIs are missing from the contracts is not known: ${reason}.`,
    contractsFine: 'No contract has an error.',
    alreadyRefused: count => `${counted(count, 'request was', 'requests were')} already refused by a route (answered 400 or above), so warnings did not check ${count === 1 ? 'it' : 'them'}. The log keeps the total, not which APIs.`,
    alreadyRefusedUnknown: 'How many requests a route had already refused was not counted in this period.',
    failed: count => `${BROKE(count)} The log keeps the total, not which APIs.`,
    failedNone: 'Warnings broke on no request.',
    summaries: count => `Read from ${counted(count, 'summary', 'summaries')} of the warning log.`,
  },
  listUnread: 'The list of APIs could not be read just now.', listNone: 'The server did not say which they are.', loading: 'the APIs',
  groupUnread: (group, what = 'APIs') => `The ${what} of ${group} could not be read just now.`,
  groupCut: (count, what = 'APIs', group) => `Only the first ${count.toLocaleString()} ${what} in ${group ?? 'this group'} were checked.`,
  job: 'What warnings cannot vouch for. A quiet log does not cover these.',
  inCode: 'In the code and contracts', contractApis: 'APIs with a contract error',
  live: {
    enforced: 'Decided by the access rules.',
    judged: 'Policy warnings only. Separate checks still apply to some messages.',
    open: 'This policy is off. Separate checks still apply to some messages.',
  },
  liveLine: state => `Live connections: ${state}`,
  apisUnread: 'its APIs could not be read', apisListed: count => `${count.toLocaleString()} APIs listed without who can use them`,
  fileUnread: 'The file could not be read.',
};

// ---- Copy of the editing pages and the entity pages -----------------------------
// What Edit, the review and the pages of one API or permission say. A sentence
// that more than one of them says is written once, in COMMON.

/** “name”. */
export const quoted = name => `\u201c${name}\u201d`;
/** "a, b or c". */
export const orList = words => (words.length > 1 ? `${words.slice(0, -1).join(', ')} or ${words.at(-1)}` : words[0] ?? '');
/** The same words at the start of a sentence. */
export const capital = words => words.charAt(0).toUpperCase() + words.slice(1);

/** What each read is called in the browser's log. Not shown on screen. */
export const LOG_NAME = { policy: 'access policy', places: 'household places', mode: 'access mode', catalog: 'permission list', permissions: 'permissions', history: 'access history',
  refusals: 'access refusals', model: 'access model', names: 'household names', system: 'system access', list: 'access list', search: 'access search', entity: kind => `access ${kind}` };

const UNCHANGED = 'Nothing was changed.';
const UNREACHABLE = 'The server could not be reached.';
const NOT_SAVED = 'The server could not check or save this change just now.';
const READ_AGAIN = `It has been read again. ${UNCHANGED} Make the change again.`;

/** What more than one page says when a change fails, a read fails or there is nothing. */
export const COMMON = {
  none: 'none', nothing: 'Nothing.', nobody: 'nobody', retry: 'Retry', close: 'Close', undo: 'Undo',
  // A list in pages, and its filter.
  previous: 'Previous', next: 'Next',
  range: (first, last, total, label) => `${first.toLocaleString()} to ${last.toLocaleString()} of ${total.toLocaleString()} ${label}`,
  filterCount: (count, label) => `Filter ${count.toLocaleString()} ${label}`, remove: 'Remove', through: 'through',
  unreachableUnchanged: `${UNREACHABLE} ${UNCHANGED}`,
  notSavedUnchanged: `${NOT_SAVED} ${UNCHANGED}`,
  refused: `The server refused this change. ${UNCHANGED}`,
  changedElsewhere: what => `${what} was changed somewhere else while this was open. ${READ_AGAIN}`,
  signedOut: how => `The sign-in has ended. Sign in again ${how}. ${UNCHANGED}`,
  signInTo: what => `Sign in as an administrator to change ${what}.`,
  onlyAdmin: what => `Only an administrator can ${what}.`,
  unread: (what, so) => `${what} could not be read just now, so ${so}.`,
  unreadNow: what => `${what} could not be read just now.`,
  nobodyCanUse: 'Nobody can use it', onlyByNameOrPattern: 'a role gives it only by name or by a pattern',
  // What is being read, for the line that says it is loading or could not be read.
  thing: { model: 'access details', policy: 'the access policy', catalog: 'the permission list', permissions: 'the permissions', history: 'the policy history' },
};

/** Household groups: the part of People, the page of one, and the making of one. */
export const GROUP = {
  one: 'Group', many: 'Groups', new: 'New group',
  job: 'People who are given roles together. Whoever is in a group has every role the group is given.',
  none: 'No group has been made yet.', nobodyIn: 'nobody', noRoles: 'no role',
  unread: COMMON.unreadNow('The groups'),
  loading: 'Reading groups…',
  changed: 'Access changed while the list was loading. Read it again to see the current groups.',
  // Groups the policy holds that were not made on these pages.
  others: 'Other groups', othersJob: 'These were not made here, so each is known by its id alone.',
  column: { group: 'Group', people: 'People', roles: 'Roles' },
  // The head of a group's page.
  people: count => counted(count, 'person', 'people'),
  summary: (people, roles, covers) => (!roles.length ? 'It is given no role, so being in it gives nothing.'
    : `Whoever is in it has ${roles.length === 1 ? 'the role' : 'the roles'} ${andList(roles)}: ${counted(covers, 'permission')} today.${people ? '' : ' Nobody is in it yet.'}`),
  // Made of.
  name: 'Name', nameOnce: 'A group’s name is set once, when it is made.', notMadeHere: 'It was not made here, and is known by its id.',
  roleToGive: 'Role to give to the group', giveRole: 'Give a role', noOtherRole: 'No other role to give',
  removeRole: role => `Take the role ${role} from this group`,
  editNote: 'Edit changes the saved policy. Warnings use it, and it refuses nothing until Enforce is on.', editNoteEnforce: 'Edit changes the access policy. A change is in force as soon as it is published.',
  youAreIn: 'You are in this group, so you cannot change which roles it has: that would change your own access. Another administrator can.',
  someoneCannot: 'Somebody in this group cannot sign in as an adult, so it can be given no role. Take them out first.',
  // Who is in it.
  gives: 'It has no role, so it gives nothing yet.', nobody: 'Nobody is in it.',
  idle: 'cannot use it as things stand', choose: 'Choose people', noneCan: 'Nobody in the household can be put in a group from this sign-in.',
  cannotTitle: 'Cannot be chosen', cannotLine: (people, why) => `${andList(people)}: ${why}`,
  cannot: { self: 'this is the sign-in you are using, and nobody changes their own access', noAccount: 'no account', notAdult: 'not an adult', either: 'not an adult with an account' },
  onlyAdults: 'Only an adult with an account can be in a group.', inAlready: 'in it now, and can be taken out',
  kept: 'The policy was changed somewhere else while this was open, so nothing was published. It has been read again. What you chose is still here: review it again.',
  changesUnread: COMMON.unreadNow('The changes to this group'),
  unknown: 'It was never saved, or a restore took it out. The groups there are now are listed under People.',
  // The making of one.
  newJob: 'Name it, choose who is in it and, if you want, a role for it. All of it is reviewed before anything is saved.',
  nameHint: 'What these people are called together.', namePlaceholder: 'Weekend helpers', shownAs: name => `It will be shown as ${quoted(name)}, with the id`, cannotRename: 'It cannot be renamed later.',
  role: 'Role', roleHint: 'Everybody in the group gets what the role gives. It can also be given later.', noRole: 'No role yet',
  needsName: 'Give the group a name with letters a to z or figures.', needsAnother: 'Choose another name.', aNew: 'A new group',
  taken: { group: 'There is a group with this name already. Choose another name, or open that group to change it.', other: 'This id is in use for something else in the household. Choose another name.' },
  twoSteps: 'The group is saved first and its role right after, as two revisions.',
  made: name => `The group ${quoted(name)} is made.`, madeWith: (name, role) => `The group ${quoted(name)} is made, and has the role ${quoted(role)}.`,
  open: 'Open the group', another: 'Make another',
  notMade: `The server did not answer, so the policy was read again: the group is not in it. ${UNCHANGED} You can review it again.`,
  unsure: name => `The server did not answer, and the policy cannot be read, so it is not known whether the group ${quoted(name)} was saved. Check before making it again.`, check: 'Check now',
  half: name => `The group ${quoted(name)} is saved, and it gives nothing.`, giveNow: 'Give the role now',
  halfWhy: (role, why) => `The role ${quoted(role)} was not given: ${{
    differs: 'it would now change something other than what you reviewed', stale: 'the policy was changed somewhere else at the same moment',
    refused: 'the server refused it', signedOut: 'the sign-in has ended', off: 'the station is in Off now', contracts: 'a contract file cannot be read',
    unreachable: 'the server could not be reached',
  }[why] ?? 'the server could not check or save it just now'}.`,
  halfUnsure: (name, role) => `The group ${quoted(name)} is saved. The server did not answer about the role ${quoted(role)}, so it is not known whether it was given. The group’s page shows it.`,
};

const WARN_MEANING = 'Warn logs what the policy would refuse. Sign-in and pairing checks can still refuse requests.';
const OFF_MEANING = 'Policy warnings are off. Existing checks still apply.';

/** The mode switch on the Overview. */
export const MODE = {
  group: 'Access mode', label: 'Mode',
  name: { off: 'Off', warn: 'Warn', enforce: 'Enforce' },
  means: {
    off: OFF_MEANING,
    warn: WARN_MEANING,
    enforce: 'The access rules decide. A request the policy does not allow is refused.',
  },
  unread: 'The mode could not be read.',
  switchUnread: COMMON.unread('The mode switch', 'it cannot be changed from here'),
  onlyAdminReads: COMMON.onlyAdmin('read or change the mode'), onlyAdminChanges: COMMON.onlyAdmin('change the mode'),
  confirm: {
    off: { title: 'Switch to Off', message: 'Warnings will stop being logged.',
      impact: 'While the station is in Off nothing records what the access rules would refuse, and the policy cannot be edited.' },
    warn: { title: 'Switch to Warn', message: WARN_MEANING },
  },
  switchMode: 'Switch mode', switchWord: 'Switch',
  switched: mode => `Switched to ${MODE.name[mode]}. The running server follows within 15 seconds.`,
  notChanged: `The mode could not be changed. ${UNCHANGED}`,
  runbook: 'Enforce is turned on by the activation procedure in the rollout runbook, not from here.',
  ready: 'Nothing is missing.',
  // Why the server would not switch, by the code it answers with.
  refusals: {
    administrator_required: `This station lets the house network into Admin, and that is not enough. ${COMMON.signInTo('the mode')}`,
    changed_concurrently: 'The mode was changed somewhere else at the same moment. This is the mode now.',
    enforce_active: 'The station is in Enforce. It is left only by the activation procedure.',
    enforce_needs_activation: 'Enforce is turned on by the activation procedure in the rollout runbook, not from here.',
    mode_unavailable: `The switch record could not be read or saved. ${UNCHANGED}`,
    invalid_mode: `The server did not accept that mode. ${UNCHANGED}`,
  },
};

/** The review every edit ends in, and why the policy cannot be changed. */
export const REVIEW = {
  title: 'Review this change', label: 'Review the change', notPublished: 'Changes not yet published',
  asking: 'Asking the server what this would change…',
  what: 'What changes', who: 'Who it changes for', when: 'When',
  changes: count => counted(count, 'change'),
  andMore: count => `and ${count.toLocaleString()} more`,
  // What changes, one line each.
  restoreTitle: number => `Restore revision ${number}`,
  restores: number => `Roles, groups, assignments and personal settings return to what revision ${number} held. It is saved as a new revision, so this can be undone too.`,
  group: id => `the group ${id}`,
  createGroupTitle: 'Create a group', createGroup: name => `Create the group ${quoted(name)}.`, inIt: people => `In it: ${andList(people)}.`, nobodyInIt: 'Nobody is in it yet.',
  giveRole: (role, who) => `Give the role ${quoted(role)} to ${who}.`,
  takeRole: (role, who) => `Take the role ${quoted(role)} away from ${who}.`,
  onlyOn: resource => `Only on ${resource.type} ${resource.id}.`,
  select: what => `Select ${what}`, selectThrough: (role, what) => `Through ${quoted(role)}, it selects ${what}`,
  stopSelecting: what => `Stop selecting ${what}`, stopSelectingThrough: (role, what) => `It no longer selects, through ${quoted(role)}, ${what}`,
  todayThatIs: 'Today that is', noneFits: 'No permission fits today.',
  limitsLead: 'Content limits for',
  limitsFor: (role, limits) => `${REVIEW.limitsLead} ${quoted(role)}: ${limits}`, limitsBefore: limits => `Before: ${limits}`,
  heirGains: role => `${quoted(role)}, which inherits from it, gains`, heirLoses: role => `${quoted(role)}, which inherits from it, loses`,
  createRole: role => `Create the role ${quoted(role)}.`, itNames: 'It names', namesNone: 'It names no permission by id.',
  inheritsFrom: roles => `It inherits from ${roles.join(', ')}.`,
  retireRole: role => `Retire the role ${quoted(role)}.`, retireDetail: 'Nobody has it and no role inherits from it.',
  changeRole: role => `Change the role ${quoted(role)}.`, renamedFrom: role => `Renamed from ${quoted(role)}.`,
  parents: (now, was) => `Parent roles: ${now.length ? now.join(', ') : COMMON.none} (was ${was.length ? was.join(', ') : COMMON.none}).`,
  itGains: 'It gains', itLoses: 'It loses',
  changeGroup: id => `Change the group ${id}.`, adds: ids => `Adds ${ids.join(', ')}.`, removes: ids => `Removes ${ids.join(', ')}.`,
  personal: (effect, person) => (effect === 'allow' ? `Allow ${person} this permission personally, ${PERSON.whateverRoles}.`
    : effect === 'deny' ? `Deny ${person} this permission personally, ${PERSON.whateverRoles}.`
      : `Remove the personal setting ${person} has on this permission. Their roles decide it again.`),
  // Who it changes for.
  gains: 'gains', loses: 'loses',
  inApps: (count, apps) => `${counted(count, 'permission')} in ${apps}`, appCount: (app, count) => `${app} (${count})`,
  shownChanges: roles => `what they are shown changes, through the role ${roles.join(', ')}`,
  cannotUse: 'This person cannot sign in as an adult, so they cannot use it for now.',
  noChange: (people, held) => `No change for ${andList(people)}${held ? `, who already ${people.length === 1 ? 'has' : 'have'} all of it` : ''}.`,
  nobody: 'Nobody’s access changes with this.', nobodyLimits: 'No permission moves, and nobody has a role whose limits change.',
  // When.
  savedAfter: number => `Saved as a new revision after revision ${number}.`,
  after: { warn: 'Warnings use this change within a few seconds. Existing checks still decide access.', enforce: 'The access rules use it at once.' },
  publishedAs: number => `Published as revision ${number}`,
  // Why a page has no Edit, in two or three words, and in a line.
  lockWord: { off: 'Read only in Off', unsaved: 'No saved policy yet', not_allowed: 'Administrators only', refused: 'Administrators only', signedOut: 'Signed out', checking: 'Checking the sign-in', unavailable: 'Policy not read', other: 'Read only here' },
  lock: {
    signIn: COMMON.signInTo('the access policy'),
    notAdmin: `${COMMON.onlyAdmin('change the access policy')} This sign-in cannot.`,
    unread: COMMON.unread('The access policy', 'it cannot be changed from here'),
    off: 'The station is in Off, so the policy is shown and cannot be changed. Switch to Warn on the Overview to edit it.',
    unsaved: 'Warn has not saved the policy yet. It does so within 15 seconds of being switched on, and nothing can be published until then.',
    readOnly: 'This sign-in can read the access policy and cannot change it.',
    stays: 'What is entered here stays, and Retry asks again.',
    unsure: 'This change was refused, and it could not be read just now whether this sign-in may still change the access policy. What is entered here stays, and Retry asks again.',
    ended: 'This sign-in has ended. What is entered here stays: sign in again in another tab, then press Retry.',
    noLonger: `${COMMON.onlyAdmin('change the access policy')} This sign-in cannot any more. What is entered here stays, and Retry asks again.`,
  },
  // Why a change was not published.
  failed: {
    stale: COMMON.changedElsewhere('The policy'),
    off: `The station is in Off now, so the policy cannot be changed. ${UNCHANGED}`,
    signedOut: COMMON.signedOut('to change the policy'),
    refused: `${COMMON.refused} Among the things it refuses: a change to an administrator’s own access, a permission this sign-in may not hand on, a permission bound to one machine, and content limits or a whole-app selection it does not accept.`,
    contracts: `A contract file cannot be read, so publishing is paused: the permissions it declares would be dropped. ${UNCHANGED} The Access overview names the file.`,
    unavailable: COMMON.notSavedUnchanged,
    unreachable: COMMON.unreachableUnchanged,
  },
};

const UNFIT = {
  not_adult: 'A child’s account cannot be an administrator or the owner.',
  no_sign_in: 'This person has no password yet, so they cannot be an administrator or the owner.',
  no_profile: 'This person has no profile, so their place cannot be changed.',
};
const SEE_HISTORY = 'Open the History to see whether anything was recorded.';

/** A person's place, and the change of it. */
export const PLACE_EDIT = {
  change: 'Change the place',
  means: {
    member: 'A member uses the house’s apps. Admin is for administrators.',
    admin: 'An administrator opens Admin and changes how the house is set up. An administrator cannot make or unmake another administrator.',
    owner: 'The owner is an administrator who also decides who the other administrators are. A household has exactly one.',
  },
  onlyAdminReads: COMMON.onlyAdmin('read who the owner and the administrators are'),
  unread: COMMON.unread('The household’s people', 'this person’s place is not shown and cannot be changed from here'),
  // Why the place has no control.
  onlyOwner: 'Only the owner,', changesThis: ', changes this.', notOwn: 'An administrator cannot change their own place.',
  noOwner: 'This household has no owner on record, so nobody can change this from here.',
  ownerStays: 'You stop being the owner only by handing the ownership to another adult who can sign in.',
  successors: 'Open the person who takes over:', noSuccessor: 'Nobody else is an adult who can sign in, so there is nobody to hand over to.',
  unfit: UNFIT, invite: 'Invite them on the Members page',
  makeAdmin: 'Make an administrator', makeMember: 'Make a member', handOver: 'Hand over ownership',
  // The review.
  title: { handover: person => `Hand over ownership to ${person}`, admin: person => `Make ${person} an administrator`, member: person => `Make ${person} a member` },
  handover: (person, outgoing) => [
    `${person} becomes the owner, and decides from then on who the administrators are.`,
    `${outgoing} stops being the owner and stays an administrator.`,
    `${person} also becomes the head of the household: whatever the house does for its head by default (the health, fitness and feed pages, the assistants) is then done for ${person}. Some of it follows only when the server next restarts.`,
    `Both are signed out everywhere. ${outgoing} signs in again as an administrator, ${person} as the owner.`,
  ],
  becomes: (person, place) => [
    place === 'admin' ? `${person} becomes an administrator, and can open Admin.` : `${person} becomes a member again, and can no longer open Admin.`,
    `${person} is signed out everywhere and signs in again for it to apply. Their other roles are kept.`,
  ],
  who: (person, outgoing = null) => `${outgoing ? `${person} and ${outgoing}` : person}. Nobody else’s place changes.`,
  whenHandover: 'Nothing is changed until you confirm on the next step.',
  whenPublished: 'At once: publishing changes the person’s profile, which is what is in force today, and records it in the History.',
  confirmTitle: person => `Make ${person} the owner?`,
  confirmWhat: person => `You cannot take this back yourself. Only ${person} can hand the ownership on again, and ${person} can make you a member.`,
  confirmWhen: 'At once. Both are signed out everywhere.',
  // What the last change did.
  handedOver: person => `Published. ${person} is now the owner, and you are an administrator. You have been signed out.`,
  wasHandedOver: 'The ownership was handed over.', signInAgain: 'Sign in again', toSeePlaces: 'to see the places.',
  done: (person, place) => `Published. ${person} is now ${A_PLACE[place]}, and signs in again for it to apply.`,
  // Why the server would not change it, by the code it answers with.
  refused: {
    owner_only: `Only the owner can change this, and this sign-in is not the owner’s. ${UNCHANGED}`,
    owner_needs_handover: `The owner stays the owner until the ownership is handed to somebody else. ${UNCHANGED}`,
    not_adult: `${UNFIT.not_adult} ${UNCHANGED}`,
    no_sign_in: `${UNFIT.no_sign_in} ${UNCHANGED}`,
    no_profile: `${UNFIT.no_profile} ${UNCHANGED}`,
    no_change: `This person already has that place. ${UNCHANGED}`,
    no_such_member: `This person is no longer in the household. ${UNCHANGED}`,
    stale: `The household’s people changed while this was open, or the review is more than five minutes old. ${READ_AGAIN}`,
    history_unavailable: 'The change could not be written to the history, so it was not made. Review the change and try again.',
    handover_unconfirmed: 'Could not confirm who owns the household. Check the household and both profiles before doing anything else.',
    membership_history_incomplete: 'History may show a change that did not finish. Check the household and member profiles before trying again.',
    login_required: COMMON.signedOut('as the owner'),
  },
  notSaved: `${NOT_SAVED} ${SEE_HISTORY}`, unreachable: `${UNREACHABLE} ${SEE_HISTORY}`,
};

const NOT_PAIRED = 'This screen is not paired, so it has no areas.';
const PAIRED_ON = 'It is paired, with its areas, on the';
const SCREENS_PAGE = 'Screens page';

/** A screen's areas, and the change of them. */
export const SCREEN = {
  area: 'Area', level: act => (act ? `${AREA_LEVEL.look} and ${AREA_LEVEL.use}` : AREA_LEVEL.look),
  noAreas: 'No areas. It opens only what every paired screen opens.',
  notPaired: NOT_PAIRED, pairedOn: PAIRED_ON, screensPage: SCREENS_PAGE,
  pairingOn: 'Pairing a screen again, replacing it and unpairing it are on the',
  // Why the areas cannot be changed from the page.
  lock: {
    notPaired: `${NOT_PAIRED} ${PAIRED_ON} ${SCREENS_PAGE}.`,
    off: 'The station is in Off, so nothing is changed from the Access view. Switch to Warn on the Overview, or change this screen on the Screens page.',
    signIn: COMMON.signInTo('this screen’s areas'),
    notAdmin: 'This sign-in cannot change a screen’s areas. It takes an administrator who has signed in; the house network alone is not enough.',
    notOffered: 'This station does not offer its pairing records to Admin, so the areas cannot be changed from here.',
    unread: COMMON.unread('The pairing record', 'the areas cannot be changed from here'),
    notListed: 'The pairing record does not list this screen as paired, so its areas cannot be changed from here.',
  },
  keepsOne: 'A paired screen keeps at least one area. To take them all away, unpair it on the Screens page.',
  // The review.
  title: name => `Change what ${name} may show`,
  gains: (area, act) => `It gains ${area}, ${act ? 'to look at and to use' : 'to look at only'}.`,
  loses: area => `It loses ${area}.`,
  more: area => `People can use ${area} on it, where they could only look.`,
  less: area => `${area} becomes look only.`,
  closes: count => `${counted(count, 'API')} it can call today will be closed to it.`,
  who: 'This screen, and whoever stands at it. Nobody’s roles change.',
  when: 'At once: publishing changes the screen’s pairing record, and the screen follows within a minute. It does not need to be paired again.',
  whenWarn: 'Warnings use the new areas. Existing checks still apply.',
  // What the last change did, and why one was not made, by the status the server answers with.
  lookOnly: area => `${area} (look only)`,
  published: areas => `Published. It may now show ${areas.join(', ')}. The screen follows within a minute.`,
  failed: {
    400: `The server did not accept these areas. ${UNCHANGED}`,
    401: COMMON.signedOut('to change this screen'),
    403: `${COMMON.refused} Changing a screen takes an administrator’s own sign-in; once Enforce is on, the installation owner’s, from the last five minutes. It is also refused when the screen is no longer paired.`,
    409: COMMON.changedElsewhere('This screen'),
  },
};

/** The page of one API or view. */
export const API_PAGE = {
  access: {
    protected: 'Needs a permission',
    public: 'Open to anyone. No permission is needed, so nobody is listed.',
    refused: 'Refused for everyone, so nobody is listed.',
    invalid: 'Its contract file has an error, so nothing can be said about who may use it.',
  },
  undeclared: 'Needs a permission, and none is declared for it.', noneDeclared: 'none declared',
  people: count => counted(count, 'person', 'people'), screens: count => counted(count, 'screen'), services: count => counted(count, 'service'),
  summary: (permission, who) => `Needs ${permission}. ${who.length ? `${andList(who)} can use it` : COMMON.nobodyCanUse}.`,
  sensitive: `sensitive: ${COMMON.onlyByNameOrPattern}`,
  alsoNeeds: 'Also needs', inAdmin: 'it is inside the administration area',
  request: 'Request', ownProof: 'Its handler checks its own proof, so warnings say nothing about it.',
  tryIt: 'Try it', openExplorer: 'Open this request in the API Explorer',
  documentation: 'Documentation only', openDocumentation: 'View the documentation in the API Explorer',
};

/** The page of one permission. */
export const PERMISSION_PAGE = {
  scope: scope => `${scope} scope`, path: 'path',
  summary: (opens, people, roles) => `Opens ${counted(opens, 'API or view', 'APIs and views')}. ${
    roles.length ? `${andList(roles)} ${roles.length === 1 ? 'gives' : 'give'} it` : 'No role gives it'}; ${
    people ? `${counted(people, 'person', 'people')} can use it` : 'nobody can use it'}.`,
  opens: 'APIs and views', nothingAsks: 'Nothing asks for this permission.',
  roles: 'roles', noRole: 'No role gives it. It reaches a person only through a personal setting.',
  how: { direct: 'by name', default: 'as a declared default', inherited: ROLE_EDIT.limitFrom.parent },
  alsoDefault: 'also its default',
};

/** Who can use an API or has a permission, each with the reason; and a list of permissions with why each is there. */
export const WHO = {
  listed: { people: 'people', screens: 'screens', services: 'services' },
  throughSetting: 'through a personal setting', notSaid: 'reason not given',
  throughPairing: 'through being paired', throughArea: 'through area',
  throughCallList: 'through its call list,', notGiven: 'not given', alsoChecks: 'the line also checks what is asked for',
  nobody: (kinds, all) => `${all ? `${COMMON.nobodyCanUse}: no` : 'No'} ${orList(kinds)} can use it.`,
  // A list of permissions as a tree.
  through: way => `through ${way}`,
  // The top rows of the tree are groups, as on the Permissions page: the same word for the same row.
  inGroups: (count, groups) => `${counted(count, 'permission')} in ${counted(groups, 'group')}`,
  match: (count, of, what) => `${count.toLocaleString()} of ${of.toLocaleString()} ${what} match`,
  undeclared: 'Not declared by any contract now:',
};

const WOULD_REFUSE = 'What Enforce would refuse';
const UNPAIRED = 'Nobody was signed in and the screen is not paired.';

/** What Enforce would refuse, read back from the warning log: on the Warnings page and on the page of one thing. */
export const REFUSAL = {
  unit: count => (count === 1 ? ' request' : ' requests'),
  title: WOULD_REFUSE, periodLabel: 'Period',
  period: {
    '24h': { label: '24 hours', words: 'the last 24 hours' },
    '3d': { label: '3 days', words: 'the last 3 days' },
    '7d': { label: '7 days', words: 'the last 7 days' },
  },
  thePeriod: 'the period',
  request: 'request', listed: 'warnings', whoAsked: 'who asked',
  requests: count => counted(count, 'request'), warnings: count => counted(count, 'warning'), apis: count => counted(count, 'API'),
  requestWord: count => (count === 1 ? 'request' : 'requests'),
  // Why the log cannot be asked.
  unavailable: {
    log_store_not_configured: 'this station has no log store set up',
    log_store_unreachable: 'the log store did not answer',
    report_failed: 'the report could not be built from what the log store returned',
  },
  // A reason in a few words, for a line that sums up several.
  short: {
    ...WARN.reasons,
    sign_in_required: 'not signed in',
    sign_in_or_enrolled_device_required: 'not signed in, and the screen is not paired',
    needs_enrolled_device_or_service: 'no credential of its own',
    not_on_the_service_list: 'not on its call list',
    not_open_to_this_screen: 'outside its areas',
    not_permitted: 'without the permission',
    no_rule_for_route: 'the API has no reviewed rule',
    no_permission_for_topic: 'the live topic has no permission',
    rules_unavailable: 'the rules could not decide',
  },
  notRecorded: 'reason not recorded',
  // Why Enforce would refuse it, and what would change that.
  why: {
    sign_in_required: 'Nobody was signed in, and only a signed-in person may use this.',
    needs_enrolled_device_or_service: 'It came with no credential of its own. Pair the screen, or issue the service its key.',
    not_on_the_service_list: 'The service’s call list does not have this call. The list is in code: add the call there, or stop the service making it.',
    not_permitted: 'Signed in, without the permission. A role or a personal setting that gives it stops the warning.',
    no_rule_for_route: 'The API has no reviewed permission, so Enforce refuses it for everyone. It needs a rule in its contract.',
    no_permission_for_topic: 'The live topic has no permission in code. Roles and pairing cannot change that.',
    rules_unavailable: 'The rules could not decide. Enforce would answer that it is unavailable.',
  },
  unpaired: `${UNPAIRED} Signing in opens it; pairing the screen does not.`,
  unpairedWith: `${UNPAIRED} Signing in opens it, or pairing the screen with`, anyArea: 'any area', theArea: 'the area',
  anyScreen: 'Every paired screen may do this, and this one asked without its pairing.',
  outsideWith: 'Outside the screen’s areas. Pairing it again with the area', opensIt: 'opens it.',
  outside: 'Outside the screen’s areas, and no area opens it.',
  // Who asked, and what for.
  who: WARN.whoWord,
  whoNote: { anonymous: 'no person, screen or service', program: 'not signed in, and no page behind it' },
  unnamed: { person: 'A person', screen: 'A screen', service: 'A service' }, somebody: 'Somebody', notRecordedWhich: 'not recorded which',
  whoOfKind: (name, kind) => `${name} (${kind})`,
  liveUnnamed: 'Live connections and messages, not named', noContract: 'no contract names it',
  roles: roles => `roles ${roles}`, claimed: names => `claimed the name ${names}`,
  open: kind => `Open the ${kind === 'operation' ? KIND.operation.one : KIND[kind].one.toLowerCase()}`,
  jump: (total, requests) => `${counted(total, 'warning')}, ${counted(requests, 'request')}`,
  next: step => `Next: ${step}`, needs: 'needs',
  stale: (was, now) => `Last checked against revision ${was}. The policy is now revision ${now}.`,
  first: at => `first ${at}`, last: (at, since) => `last ${at}${since ? ` (${since})` : ''}`, lastSeen: since => `, last ${since}`,
  moreReasons: count => `; ${count} more`,
  notListed: count => `${counted(count, 'more warning is', 'more warnings are')} not listed: the report holds the 500 most frequent.`,
  // The classes.
  topOf: word => `${word}: who asked most`,
  topCount: (requests, apis, whole) => `${whole ? '' : 'at least '}${counted(requests, 'request')}${apis ? `, ${counted(apis, 'API')}` : ''}`,
  andMore: count => `and ${count.toLocaleString()} more`, allOf: count => `All ${counted(count, 'warning')}`,
  byClass: 'Warnings by what would stop them', under1: 'under 1%',
  noneListed: 'None of these is among the 500 most frequent warnings, which is what the report lists.', noneInPeriod: 'None in this period.',
  // What makes the figures of a period lower than the truth.
  lowRows: 'The log store returned fewer rows than it holds, so these counts are low.',
  listFull: 'The list of warnings filled up in this period, so later ones were not recorded.',
  gaps: count => `${counted(count, 'stretch', 'stretches')} of the period had no summary: warnings were not running then.`,
  broke: BROKE,
  // Before there are rows to show.
  reading: 'Reading the warning log…',
  unread: `${COMMON.unreadNow(WOULD_REFUSE)} The rest of this page does not depend on it.`,
  cannotAsk: why => `The warning log cannot be asked: ${why}. So this page cannot say what Enforce would refuse. Everything else here is read from the access model and does not depend on the log.`,
  askAgain: 'Ask again',
  off: `The station is in Off. ${OFF_MEANING}`,
  switchToWarn: 'Switch to Warn on the Overview', toSee: 'to see what Enforce would refuse.',
  offEarlier: 'The station is in Off, so warnings are not being produced now. What follows was logged earlier in this period, while warnings were on.',
  // What was checked, so that an empty list is not read as "covered".
  noSummaryYet: 'No summary has been logged in this period yet, so how many requests were checked is not known.',
  nothingChecked: period => `No request was checked in ${period}, so this says nothing about what Enforce would refuse.`,
  checked: (count, from, to) => `${counted(count, 'request')} and live messages were checked across the house, between ${from} and ${to}.`,
  // The whole house.
  job: 'Requests that passed existing checks and that Enforce would refuse under the saved policy.',
  raised: 'raised a warning', wouldRefuse: 'would have been refused', inPeriodIn: period => `in ${period}, in`, from: 'from', whoAskedOn: 'who asked, on',
  nothingRefused: period => `Nothing would have been refused in ${period}.`,
  figuresLow: 'These figures are low.', saysWhy: 'says why.',
  byWho: 'By who', byApi: 'By API',
  // The period's own figures for what was not covered.
  inPeriod: period => `In ${period}`, inPeriodFromLog: period => `In ${period}, from the warning log`,
  cannotAskFigures: 'The warning log cannot be asked, so there are no figures for the period.',
  undecided: 'No separate Warn decision', noOpening: 'Of these, no opening connection on record', noSummaryLogged: 'No summary was logged in this period, so nothing was counted.',
  stretches: 'Stretches with no summary:', span: (from, to) => `${from} to ${to}`,
  undecidedIn: period => `Requests and live messages without a separate Warn decision, in ${period}`,
  // Why Warn made none. A log from before it said why has no reason: that is not the same as one it could not name.
  undecidedWhy: { route_check: 'Checked by the API itself', connection_check: 'Checked by the live connection', missed_start: 'No opening connection on record', unknown: 'Reason not known' },
  undecidedUnrecorded: 'Reason not recorded',
  noOpeningMeans: 'Some of the station’s own messages never open a connection, so this is not a fault by itself.',
  neverTitle: 'Never looked at', neverLine: list => `Warnings never look at: ${list}.`,
  never: {
    scheduled_jobs: 'scheduled jobs', command_line_tools: 'command-line tools', mqtt_inputs: 'MQTT inputs',
    checks_inside_handlers: 'checks a handler makes for itself', content_limits: 'roles that limit photos and films',
    playback_rules: 'playback rules', secure_connection_and_recent_sign_in: 'whether the connection is secure and the sign-in recent',
  },
  // The part on the page of one thing.
  scope: {
    person: { job: 'What this person asked for that worked, and that Enforce would refuse under the saved policy.', what: 'this person asked for' },
    screen: { job: 'What this screen asked for that worked, and that Enforce would refuse.', what: 'this screen asked for' },
    service: { job: 'What this service asked for that worked, and that Enforce would refuse.', what: 'this service asked for' },
    operation: { job: 'Who asked for this, got it, and would be refused by Enforce.', what: 'asked of this' },
    permission: { job: 'Requests that need this permission, worked, and would be refused by Enforce; and for whom.', what: 'that needs this permission' },
    role: { what: 'people with this role asked for', from: 'from people with this role',
      // A paired screen can be given a role too: said only when one asked.
      withScreens: { what: 'people and screens with this role asked for', from: 'from people and screens with this role' },
      note: 'They have the role now. It is not necessarily the cause.',
      missing: 'The server does not know this role yet, so it cannot say what the people who have it asked for.',
      // What the log says of itself is the household's, so it is worded as that and never as the role's.
      unchecked: period => `Nothing was checked in the household in ${period}, so this says nothing about the people with this role.`,
      lowRows: 'The household’s warning log could not be read whole, so some of these may be missing.',
      listFull: 'The household’s list of warnings filled up in this period, so some of these may be missing.' },
    group: { what: 'people in this group asked for', from: 'from people in this group',
      note: 'They are in the group now. It is not necessarily the cause.',
      missing: 'The server does not know this group yet, so it cannot say what the people in it asked for.',
      unchecked: period => `Nothing was checked in the household in ${period}, so this says nothing about the people in this group.`,
      lowRows: 'The household’s warning log could not be read whole, so some of these may be missing.',
      listFull: 'The household’s list of warnings filled up in this period, so some of these may be missing.' },
  },
  published: (revision, at) => `Revision ${revision} was published at ${at}. Warnings logged before then stay listed until they leave the period. One that has stopped keeps a last seen time before then. This list is read again twice in the next 70 seconds.`,
  noWarnings: period => `No warnings in ${period}.`,
  ownProof: 'Warnings do not cover this API: its handler checks its own proof. Nothing is ever listed for it, whatever Enforce would do.',
};

/** A role's page. */
export const ROLE_PAGE = {
  people: API_PAGE.people, nobodyHas: 'nobody has it',
  // How many groups they are in is said once, over the tree that shows them.
  summary: (total, people) => `Gives ${counted(total, 'permission')}${people ? ` to ${counted(people, 'person', 'people')}` : ''}.`,
  // Where the total comes from, when part of it is a parent role's: so the figure above and the ones under Holds agree.
  sources: (own, inherited, parents) => `${own.toLocaleString()} of its own and ${inherited.toLocaleString()} from ${andList(parents)}.`,
  givesNothing: 'Gives nothing: it holds no pattern and names no permission.',
  // Made of.
  builtInJob: 'Built in. Nothing is stored for it: it is worked out from each person’s place in the household.',
  alsoGives: 'it also gives what they give', limit: 'Content limit',
  group: 'Given to group', emptyGroup: 'nobody is in this group', takeFromGroup: id => `Take the role from group ${id}`,
  retire: 'Retire this role',
  // Gives: what it holds, and why each permission it covers is there.
  noPattern: 'No pattern. It gives the defaults the contracts declare for it.', nothingOwn: 'Nothing of its own.',
  everything: 'everything a role can hold, and whatever is declared later', from: 'from',
  namedHere: 'named on this role', defaults: 'its defaults', aPattern: 'a pattern', aDefault: 'a default of this role', throughPattern: 'through a pattern it holds',
  kept: list => `Under its patterns by name and never a role’s: ${list}.`,
  withheld: { administratorOnly: 'an administrator’s alone', ownerOnly: 'the owner’s alone', personal: 'a person’s own records', installation: 'the installation’s', other: 'kept back for another reason' },
  denied: 'Denied', deniedJob: 'Refused to this role, whatever else gives them.',
  nobody: 'Nobody has this role.',
  notInPolicy: 'Not in the policy',
};

const APIS_IN_APPS = (apis, apps) => `${counted(apis, 'API')} in ${counted(apps, 'app')}`;
const EMPTY_CALL_LIST = 'Its call list is empty';

/** The page of a person, a screen or a service: what its header says, and its own parts. */
export const PRINCIPAL = {
  listed: { apps: 'apps', routes: 'routes', lines: 'lines', topics: 'topics' },
  person: {
    comes: (count, through) => `${counted(count, 'permission')}${through.length ? `, through ${andList(through)}` : ''}.`,
    canUse: comes => `Can use ${comes}`, saved: (comes, mode) => `The saved policy gives ${comes} ${savedNow(mode)}`,
    noAccount: 'No account. This person can sign in nowhere, so they can use nothing.',
    nothing: 'Can use nothing: no role or personal setting gives a permission.',
    aSetting: 'a personal setting', group: id => `group ${id}`,
  },
  screen: {
    areas: count => counted(count, 'area'),
    notPaired: 'Not paired. It can be paired, and opens nothing until it is.',
    summary: (apis, apps, areas) => `Can use ${APIS_IN_APPS(apis, apps)}, ${areas ? `through ${counted(areas, 'area')}` : WHO.throughPairing}.`,
    undeclared: 'Opened, and declared by no contract',
  },
  service: {
    lines: count => `${counted(count, 'line')} on its call list`,
    summary: (apis, apps) => `Can use ${APIS_IN_APPS(apis, apps)}, through its call list.`,
    empty: `${EMPTY_CALL_LIST}, so it can use nothing.`, noLines: `${EMPTY_CALL_LIST}.`,
    job: `Its ${WORD.callList.toLowerCase()}, which is set in code:`, noSource: 'source not given',
    alsoChecks: 'also checks what is asked for', declaredAs: 'declared as', noMatch: 'no declared API matches',
    way: { sends: 'sends', hears: 'hears' },
  },
};

/** What a failed read means to the person looking at it, and why a count could not be given. */
export const PROBLEM = {
  thisPage: 'This page',
  signIn: { title: 'Sign in to read the access model', detail: 'The access model names people and what each can do, so it always takes a signed-in administrator.' },
  notAdmin: { title: 'Only an administrator can read the access model', detail: 'This sign-in does not open it. Nothing here is shown to anyone else.' },
  missing: { title: what => `${what} is not in the access model`, detail: 'It may have been renamed or removed. Search for it in the bar above.' },
  unavailable: { title: what => `${what} could not be loaded.`, detail: `Try again in a moment. ${UNCHANGED}` },
  failed: { title: what => `${what} failed to load`, detail: 'Check the connection, then try again.' },
  // A word the server gives for a count it could not compute, in plain language.
  reasons: {
    member_list_unreadable: 'the household’s people could not be read',
    member_list_unavailable: 'the household’s people are not available',
    pairing_unavailable: 'pairing is not set up on this station',
    pairings_unavailable: 'pairing is not set up on this station',
    pairing_records_unreadable: 'the pairing records could not be read',
    policy_unreadable: 'the access policy could not be read',
    policy_unavailable: 'there is no access policy to read',
    routes_not_surveyed: 'the routes have not been surveyed since the server started',
    incomplete_route_survey: 'the server could not survey every route',
    contracts_unavailable: 'a contract could not be read',
  },
  notKnown: 'not known',
  overview: 'Access overview',
  noPage: { title: 'There is no Access page at this address', detail: 'Pages here are for one API, view, permission, role, person, screen or service. The address may be mistyped, or it may be an old link.' },
};

/** The bar every Access page sits under: the places, the search, the mode. */
export const BAR = {
  overview: 'Overview', picker: 'Access page',
  search: 'Search access', results: 'Search results', searching: 'Searching…',
  searchUnread: COMMON.unreadNow('The search'),
  allMatching: (kind, query) => `${TREE.back(kind)} matching ${quoted(query)}`,
  mode: word => `Mode: ${word}`, changeMode: 'Change the mode',
};

/** The Actions map describes the saved policy, one subject and target at a time. */
export const ACTIONS = {
  title: 'Actions', action: 'Action', rules: 'Rules', groups: 'Groups', pages: 'Pages', openPages: 'Open pages',
  search: 'Find an action, API or page', prompt: 'Name, ID or address', show: 'Show', all: 'All',
  leaveRole: 'Discard the unsaved changes to this role?',
  copy: name => name + ' copy',
  gives: (count, total) => count == null ? 'Action count unavailable' : `Gives ${count.toLocaleString()} of ${total.toLocaleString()} actions`,
  listed: count => counted(count, 'action') + ' listed',
  byName: 'By name', roleRequirements: 'A role alone isn’t enough. Each action can have other requirements.',
  otherGrants: 'Separate grants outside this role’s definition', matchingLater: 'including future matching actions',
  roleCounts: 'Role counts include separate grants.',
  definitionCount: 'The Actions column counts what the role definition gives.',
  separateGrant: 'Separate grant', directOrGrant: 'By name or separate grant', sourceUnknown: 'Source unknown',
  pickerJob: 'Branch counts cover actions in this picker. A branch tick includes future actions.',
  pickerCount: (held, total) => `${held.toLocaleString()} of ${counted(total, 'action')} held`,
  from: 'From', via: 'via', route: 'Via', originUnknown: '(origin unknown)', actions: 'actions',
  looking: 'Looking at', everyone: 'Everyone', allRoles: 'All roles', extra: 'Extra rules',
  target: 'Target', anyTarget: 'No target selected', custom: 'Check a different target', targetType: 'Target type',
  targetId: 'Target ID', verify: 'Check target', unverified: 'The station could not verify this target.',
  malformed: 'Choose both the type and ID of the target.', clear: 'Clear filters',
  loading: 'Reading actions…', incomplete: 'Unknown. The full list of actions could not be read.',
  unknown: 'Unknown. The station could not confirm these results.', missing: 'This entry is missing from the catalog.',
  noMatches: 'No matches. Try another name, ID or address.',
  count: (actions, groups) => counted(actions, 'action') + ' in ' + counted(groups, 'group'),
  results: count => counted(count, 'result'), pageCount: count => counted(count, 'page'),
  actionCount: count => counted(count, 'action'), apiCount: count => counted(count, 'API'),
  otherApis: count => counted(count, 'other API'),
  second: count => count + (count === 1 ? ' needs a second action' : ' need a second action'),
  conditionalSecond: count => count + ' may need a second action',
  statuses: { covered: 'Covered by the policy', not_covered: 'Not covered by the policy', depends: 'Depends', unknown: 'Unknown' },
  totals: { covered: 'Covered', not_covered: 'Not covered', depends: 'Depends', unknown: 'Unknown' },
  filter: { open: 'Open to anyone', refused: 'Refused for everyone', uncovered: 'Checks for itself' },
  entry: { public: 'Open to anyone', refused: 'Refused for everyone', invalid: 'Contract error' },
  self: 'Checks for itself', missingRule: 'Missing rule', inRole: 'In this role', outside: 'Not in this role',
  roleUnknown: 'Role information unavailable', noRole: 'No role gives this action', roleOnly: 'A role alone isn’t enough',
  conditions: 'Action requirements', proof: 'Requires', by: 'Through',
  subject: 'The person themselves, or who they asked to help',
  personal: 'About one person’s records', household: 'Within this household', system: 'For this installation',
  relationship: 'The owner of the equipment or the equipment itself', phoneOwner: 'The phone’s owner or the phone itself',
  admin: 'An adult administrator or an adult with a role that includes this action',
  owner: 'The adult owner', grant: 'The policy must allow this action.',
  account: 'a signed-in person', equipment: 'a phone, screen or other connected equipment', phone: 'a phone',
  service: 'a service', anonymous: 'an unidentified visitor',
  proofs: { session: 'a valid session', service: 'service credentials', device: 'proof from the equipment', open: 'an unidentified request',
    biometric_user: 'a fingerprint', pin: 'a PIN' },
  phoneProof: 'phone proof', surfaces: { browser: 'a browser', service: 'a service', cli: 'the command line',
    job: 'a scheduled job', kiosk: 'a kiosk', room: 'a room screen' },
  direct: 'Named directly', inherited: name => 'Inherited from ' + name,
  future: 'includes new actions in this branch', pattern: 'Through a pattern',
  denial: 'A personal denial takes priority over a role.', limited: 'Limited assignment',
  settings: { allow: 'personal allowance', deny: 'personal denial' },
  personalUnknown: 'Personal settings unavailable', assignmentUnknown: 'Assignment limits unavailable',
  only: 'Only', except: 'Except', verifyUnknown: 'unverified', own: 'Only their own records', others: 'Only other people’s records',
  moreCheck: 'A further check is required', limitedCalls: count => count + ' requests',
  missingAction: 'Missing', policyReason: {
    target_unverified: 'The station could not verify this target.', changed_while_reading: 'Access changed while it was being read.',
    review_not_allowed: 'This sign-in cannot review this person’s access.', member_not_verified: 'The person could not be verified.',
    no_account: 'This person has no account.', not_reviewable: 'The station could not check this action.',
    not_paired: 'This screen is not paired.', explicit_denial: 'A personal denial takes priority over a role.',
  },
  also: 'Also needs', someAlso: 'Some requests also need', primary: 'Main permission',
  alsoWhen: { tag_lookup: 'Looking up a tag first also needs' },
  pageNote: 'Opening a page and using what is on it have separate rules.',
  opens: count => 'Required to open ' + counted(count, 'page'),
  details: 'Who has it, warnings and changes', more: count => 'Show all ' + count,
  back: 'Back to the list', section: { nfc: 'NFC tags', iam: 'Access management' },
  channel: { http: 'APIs', cli: 'Command line', job: 'Scheduled jobs', ws: 'Live topics', spa: 'Pages' },
  actionName: (name, id) => name + ' ' + id, variant: (method, variant, path, id) => [method, variant, path, id].filter(Boolean).join(' '),
  pageNames: {
    '/': 'Station start', '*': 'Page not found', '/admin/*': 'Admin pages',
    '/admin/household/nfc': 'Household NFC tags', '/admin/developer/api-explorer': 'API Explorer',
    '/admin/access': 'Access overview', '/admin/access/actions': 'Actions', '/admin/household/access/:section': 'Household access',
    '/admin/access/roles': KIND.role.many, '/admin/access/role': 'Role list', '/admin/access/role/:id': 'Role details',
    '/admin/access/roles/new': ROLE_EDIT.newRole, '/admin/access/new-role': 'New role shortcut',
    '/admin/access/permissions': KIND.permission.many, '/admin/access/permission': 'Permission list',
    '/admin/access/permission/:id': 'Permission details', '/admin/access/views': KIND.view.many,
    '/admin/access/apis': KIND.operation.many, '/admin/access/operation': 'API list', '/admin/access/operation/:id': 'API details',
    '/admin/content/filter': 'Content filter', '/setup': 'Station setup', '/auto': 'Car mode',
    '/settings/sessions': 'Your sign-ins', '/admin/household/sessions': 'Household sign-ins',
    '/admin/household/people': 'Household members', '/admin/apps/:appId': 'App settings',
    '/admin/system/integrations/homeassistant/bridge': 'Home Assistant bridge',
    '/invite/:token': 'Accept an invitation', '/screen/:screenId/*': 'Screen by name',
    '/screens/:screenId/*': 'Named screen pages', 'nested:/admin/*': 'Other Admin pages',
    '/admin/access/*': 'Other access pages', '/tv/*': 'TV pages', '/games/play/:system/:game': 'Play a game',
  },
  pageName: (name, last) => name + (last === '*' ? ' pages' : last?.startsWith(':') ? ' details' : ''),
  onScreen: name => name + ' on a screen',
  filterFor: (label, value) => label + ' ' + value,
};
