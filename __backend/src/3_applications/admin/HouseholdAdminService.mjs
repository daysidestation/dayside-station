/**
 * HouseholdAdminService - Application service for household admin CRUD.
 *
 * Owns the persistence + business rules that the admin household router used to
 * inline: household config, per-user profiles, auth-status derivation, and the
 * device registry. The router becomes a thin HTTP shell that extracts params,
 * calls a method, and shapes the response. All error cases throw typed errors
 * (ValidationError/NotFoundError/ConflictError) that the router's P1.3 string
 * error-middleware maps to 400/404/409.
 *
 * Data sources (relative to data root):
 * - household/household.yml         -- household settings + user list (task-13; was household/config/household.yml)
 * - users/{username}/profile.yml    -- per-user profiles
 * - users/{username}/account/login.yml -- per-user login state (read-only here; falls back to legacy auth/login.yml)
 * - household/hardware/devices.yml  -- device registry (task-13; was household/config/devices.yml)
 */
import {
  ValidationError,
  NotFoundError,
  ConflictError
} from '#apps/common/errors/SemanticErrors.mjs';
import { isUsableName } from '#apps/common/nameRule.mjs';
import { membershipKey, membershipOf } from '#domains/access/services/ProfileMembership.mjs';

const MEMBERSHIP_ELSEWHERE = 'Owner and Administrator are changed by the owner on the person\'s Access page.';

const roleKey = ({ roles }) => JSON.stringify([...(Array.isArray(roles) ? roles : [])].sort());

/**
 * Validate that an identifier is safe (alphanumeric, hyphens, underscores only).
 * Prevents path traversal attacks.
 * @param {string} str
 * @returns {boolean}
 */
function isValidId(str) {
  return /^[a-zA-Z0-9_-]+$/.test(str);
}

const YAML_DUMP_OPTS = { indent: 2, lineWidth: -1, noRefs: true };

export class HouseholdAdminService {
  #configStore;
  #endAccess;
  #endSessions;

  /**
   * @param {Object} deps
   * @param {Object} deps.configStore - Semantic admin configuration store
   * @param {(username: string) => void} [deps.endAccess] - Signs a removed person out for good
   * @param {(username: string) => void} [deps.endSessions] - Signs a person out so new roles apply
   * @param {Object} [deps.logger=console] - Logger instance
   */
  constructor({ configStore, endAccess = () => {}, endSessions = () => {}, logger = console }) {
    if (!configStore) throw new Error('HouseholdAdminService requires a configStore dependency');
    this.#configStore = configStore;
    this.#endAccess = endAccess;
    this.#endSessions = endSessions;
    this.logger = logger;
  }

  // ---------------------------------------------------------------------------
  // Path + persistence helpers (moved verbatim from the router)
  // ---------------------------------------------------------------------------

  /** Read household config from household/household.yml */
  #readHousehold() {
    return this.#configStore.readHousehold();
  }

  /** Write household config to household/household.yml */
  #writeHousehold(data) {
    this.#configStore.writeHousehold(data);
  }

  /** Read a user's profile from users/{username}/profile.yml */
  #readProfile(username) {
    return this.#configStore.readMemberProfile(username);
  }

  /** Write a user's profile to users/{username}/profile.yml */
  #writeProfile(username, data) {
    this.#configStore.writeMemberProfile(username, data);
  }

  /** Read a user's login data from users/{username}/account/login.yml (legacy auth/login.yml fallback is in the store) */
  #readLoginData(username) {
    return this.#configStore.readMemberLogin(username);
  }

  /**
   * Read devices map from household/hardware/devices.yml.
   *
   * Copied onto a null-prototype object and tested with `Object.hasOwn`, never
   * truthiness: `devicesMap[id]` answered for `constructor`/`toString`/`__proto__`
   * (all valid ids) from Object.prototype, and missed a device declared with an
   * empty body (`bare-device:` loads as null).
   */
  #readDevices() {
    return Object.assign(Object.create(null), this.#configStore.readDevices() || {});
  }

  /** Write devices map to household/hardware/devices.yml */
  #writeDevices(devices) {
    this.#configStore.writeDevices(devices);
  }

  // ---------------------------------------------------------------------------
  // Household
  // ---------------------------------------------------------------------------

  /**
   * Read household config + all member profiles.
   * @returns {{ household: Object, members: Array<Object> }}
   */
  getHousehold() {
    const household = this.#readHousehold();
    const members = (household.users || []).map(username => {
      const profile = this.#readProfile(username);
      return profile || { username, display_name: username };
    });
    this.logger.info?.('admin.household.read', { memberCount: members.length });
    return { household, members };
  }

  /**
   * Update household top-level fields (name, head, apps).
   * @param {Object} body
   * @returns {{ household: Object }}
   */
  updateHousehold(body = {}) {
    const household = this.#readHousehold();
    const { name, head, apps } = body;
    // The head is the owner. It moves only by the owner's handover (Access, the person's page).
    if (head !== undefined && head !== household.head) throw new ConflictError(MEMBERSHIP_ELSEWHERE, { code: 'membership_protected' });
    if (name !== undefined) {
      if (!isUsableName(name)) throw new ValidationError('Enter a household name of 1 to 100 characters');
      household.name = name.trim();
    }
    if (apps !== undefined) household.apps = apps;
    this.#writeHousehold(household);
    this.logger.info?.('admin.household.updated');
    return { household };
  }

  // ---------------------------------------------------------------------------
  // Members
  // ---------------------------------------------------------------------------

  /**
   * Create a new member (profile + add to household users list).
   * @param {Object} body
   * @returns {Object} the created profile
   * @throws {ValidationError} invalid/missing username
   * @throws {ConflictError} member already exists
   */
  createMember(body = {}) {
    const { username, display_name, type, group, group_label, birthyear, email } = body;

    if (!username || typeof username !== 'string') {
      throw new ValidationError('Field "username" is required and must be a string', { field: 'username' });
    }
    if (!isValidId(username)) {
      throw new ValidationError('Field "username" must contain only alphanumeric characters, hyphens, or underscores', { field: 'username' });
    }

    const household = this.#readHousehold();
    const users = household.users || [];

    if (users.includes(username) || this.#readProfile(username)) {
      throw new ConflictError(`Member "${username}" already exists`);
    }

    const profile = {
      version: '1.0',
      username,
      household_id: household.household_id || 'default',
    };
    if (display_name !== undefined) profile.display_name = display_name;
    if (email !== undefined) profile.email = email;
    if (birthyear !== undefined) profile.birthyear = birthyear;
    if (type !== undefined) profile.type = type;
    if (group !== undefined) profile.group = group;
    if (group_label !== undefined) profile.group_label = group_label;

    this.#writeProfile(username, profile);

    users.push(username);
    household.users = users;
    this.#writeHousehold(household);

    this.logger.info?.('admin.household.member.created', { username });
    return profile;
  }

  /**
   * Read a specific user's profile + auth status.
   * @param {string} username
   * @returns {{ member: Object, authStatus: Object }}
   * @throws {ValidationError} invalid username format
   * @throws {NotFoundError} member not in household / profile missing
   */
  getMember(username) {
    if (!isValidId(username)) {
      throw new ValidationError('Invalid username format', { field: 'username' });
    }

    const household = this.#readHousehold();
    const users = household.users || [];
    if (!users.includes(username)) {
      throw new NotFoundError(`Member "${username}" not found in household`);
    }

    const profile = this.#readProfile(username);
    if (!profile) {
      throw new NotFoundError(`Profile for "${username}" not found`);
    }

    const loginData = this.#readLoginData(username);
    const authStatus = {
      hasPassword: !!loginData?.password_hash,
      invitedAt: loginData?.invited_at || null,
      invitedBy: loginData?.invited_by || null,
      lastLogin: loginData?.last_login || null
    };

    this.logger.info?.('admin.household.member.read', { username });
    return { member: profile, authStatus, place: membershipOf(household, profile, username) };
  }

  /**
   * Update a user's profile (username field cannot change).
   * @param {string} username
   * @param {Object} body
   * @returns {Object} the updated profile
   * @throws {ValidationError} invalid username format
   * @throws {NotFoundError} member not in household / profile missing
   */
  updateMember(username, body = {}) {
    if (!isValidId(username)) {
      throw new ValidationError('Invalid username format', { field: 'username' });
    }

    const household = this.#readHousehold();
    const users = household.users || [];
    if (!users.includes(username)) {
      throw new NotFoundError(`Member "${username}" not found in household`);
    }

    const profile = this.#readProfile(username);
    if (!profile) {
      throw new NotFoundError(`Profile for "${username}" not found`);
    }

    const updatedProfile = { ...profile };
    for (const [key, value] of Object.entries(body)) {
      if (key === 'username') continue; // Cannot change username
      updatedProfile[key] = value;
    }

    // A role is a plain word. Anything else (a list inside the list) reads as nothing here and as a role to a check that looks it up.
    if (updatedProfile.roles !== undefined && !(Array.isArray(updatedProfile.roles) && updatedProfile.roles.every(role => typeof role === 'string'))) {
      throw new ValidationError('Field "roles" must be a list of role names', { field: 'roles' });
    }
    // The owner is the owner as an adult of this household: neither is edited away from under them.
    if (household.head === username && (updatedProfile.birthyear !== profile.birthyear || updatedProfile.household_id !== profile.household_id)) {
      throw new ConflictError('The owner\'s birth year and household are not changed here.', { code: 'membership_protected' });
    }
    // Owner and administrator are not profile edits: any administrator could otherwise make one, themself included.
    if (membershipKey(updatedProfile) !== membershipKey(profile)) {
      throw new ConflictError(MEMBERSHIP_ELSEWHERE, { code: 'membership_protected' });
    }

    // First, so a failure never leaves a session with roles the profile lost.
    if (roleKey(updatedProfile) !== roleKey(profile)) this.#endSessions(username);
    this.#writeProfile(username, updatedProfile);

    this.logger.info?.('admin.household.member.updated', { username });
    return updatedProfile;
  }

  /**
   * Remove a member from the household users list and end their sign-in. Their
   * profile and history stay on disk. The head of the household cannot be removed.
   * @param {string} username
   * @returns {{ username: string }}
   * @throws {ValidationError} invalid username format
   * @throws {NotFoundError} member not in household
   * @throws {ConflictError} member is the head of the household
   */
  deleteMember(username) {
    if (!isValidId(username)) {
      throw new ValidationError('Invalid username format', { field: 'username' });
    }

    const household = this.#readHousehold();
    const users = household.users || [];
    const index = users.indexOf(username);

    if (index === -1) {
      throw new NotFoundError(`Member "${username}" not found in household`);
    }

    if (household.head === username) {
      throw new ConflictError('The head of the household cannot be removed.');
    }

    // First, so a failure leaves a listed person without a password, never an
    // unlisted person who can still sign in.
    this.#endAccess(username);
    users.splice(index, 1);
    household.users = users;
    this.#writeHousehold(household);

    this.logger.info?.('admin.household.member.deleted', { username });
    return { username };
  }

  // ---------------------------------------------------------------------------
  // Devices
  // ---------------------------------------------------------------------------

  /**
   * List all devices as an array of `{ id, ...config }`.
   * @returns {Array<Object>}
   */
  listDevices() {
    const devicesMap = this.#readDevices();
    const devices = Object.entries(devicesMap).map(([id, config]) => ({ id, ...config }));
    this.logger.info?.('admin.household.devices.listed', { count: devices.length });
    return devices;
  }

  /**
   * Add a new device.
   * @param {Object} body
   * @returns {Object} the created device as `{ id, ...device }`
   * @throws {ValidationError} invalid/missing id or type
   * @throws {ConflictError} device already exists
   */
  createDevice(body = {}) {
    const { id, type, ...rest } = body;

    if (!id || typeof id !== 'string') {
      throw new ValidationError('Field "id" is required and must be a string', { field: 'id' });
    }
    if (!isValidId(id)) {
      throw new ValidationError('Field "id" must contain only alphanumeric characters, hyphens, or underscores', { field: 'id' });
    }
    if (!type || typeof type !== 'string') {
      throw new ValidationError('Field "type" is required and must be a string', { field: 'type' });
    }

    const devicesMap = this.#readDevices();

    if (Object.hasOwn(devicesMap, id)) {
      throw new ConflictError(`Device "${id}" already exists`);
    }

    const device = { type, ...rest };
    devicesMap[id] = device;
    this.#writeDevices(devicesMap);

    this.logger.info?.('admin.household.device.created', { id, type });
    return { id, ...device };
  }

  /**
   * Read a single device.
   * @param {string} deviceId
   * @returns {Object} `{ id, ...device }`
   * @throws {ValidationError} invalid device id format
   * @throws {NotFoundError} device not found
   */
  getDevice(deviceId) {
    if (!isValidId(deviceId)) {
      throw new ValidationError('Invalid device ID format', { field: 'deviceId' });
    }

    const devicesMap = this.#readDevices();

    if (!Object.hasOwn(devicesMap, deviceId)) {
      throw new NotFoundError(`Device "${deviceId}" not found`);
    }

    this.logger.info?.('admin.household.device.read', { id: deviceId });
    return { id: deviceId, ...devicesMap[deviceId] };
  }

  /**
   * Update a device (id field cannot change).
   * @param {string} deviceId
   * @param {Object} body
   * @returns {Object} the updated device as `{ id, ...device }`
   * @throws {ValidationError} invalid device id format
   * @throws {NotFoundError} device not found
   */
  updateDevice(deviceId, body = {}) {
    if (!isValidId(deviceId)) {
      throw new ValidationError('Invalid device ID format', { field: 'deviceId' });
    }

    const devicesMap = this.#readDevices();

    if (!Object.hasOwn(devicesMap, deviceId)) {
      throw new NotFoundError(`Device "${deviceId}" not found`);
    }

    const updatedDevice = { ...devicesMap[deviceId] };
    for (const [key, value] of Object.entries(body)) {
      if (key === 'id') continue; // Cannot change id
      updatedDevice[key] = value;
    }

    devicesMap[deviceId] = updatedDevice;
    this.#writeDevices(devicesMap);

    this.logger.info?.('admin.household.device.updated', { id: deviceId });
    return { id: deviceId, ...updatedDevice };
  }

  /**
   * Remove a device.
   * @param {string} deviceId
   * @returns {{ id: string }}
   * @throws {ValidationError} invalid device id format
   * @throws {NotFoundError} device not found
   */
  deleteDevice(deviceId) {
    if (!isValidId(deviceId)) {
      throw new ValidationError('Invalid device ID format', { field: 'deviceId' });
    }

    const devicesMap = this.#readDevices();

    if (!Object.hasOwn(devicesMap, deviceId)) {
      throw new NotFoundError(`Device "${deviceId}" not found`);
    }

    delete devicesMap[deviceId];
    this.#writeDevices(devicesMap);

    this.logger.info?.('admin.household.device.deleted', { id: deviceId });
    return { id: deviceId };
  }
}

export default HouseholdAdminService;
