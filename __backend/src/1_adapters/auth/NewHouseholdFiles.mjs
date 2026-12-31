import path from 'node:path';
import { isEmptyInstall, SETUP_MARKER, SETUP_WORK_DIR } from '#system/boot/emptyInstall.mjs';
import { deleteDir, dirExists, ensureDir, readDirectory, renameFile, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';

/**
 * Writes a first household into an empty data folder.
 *
 * Everything is built under `.setup/` and moved into place with
 * `system/config` last. The server treats the folder as empty until that last
 * move, so an interruption leaves setup open to run again.
 */
export class NewHouseholdFiles {
  constructor({ dataDir, clock = Date.now, onStep = null }) {
    this.dataDir = dataDir;
    this.clock = clock;
    this.onStep = onStep;
  }

  isEmpty() { return isEmptyInstall(this.dataDir); }

  publish({ username, displayName, birthyear, householdName, timezone, passwordDigest, authenticationConfiguration }) {
    const at = relative => path.join(this.dataDir, relative);
    const build = path.join(SETUP_WORK_DIR, `build-${this.clock()}`);
    const files = {
      'system-config/system.yml': {
        timezone, households: { default: 'default' },
        // A new station records no device input until an administrator turns that device on.
        app: { relay_inputs: 'opt-in' },
      },
      'system-config/auth.yml': authenticationConfiguration,
      'household/household.yml': { household_id: 'default', name: householdName, head: username, users: [username] },
      [`users/${username}/profile.yml`]: {
        username, household_id: 'default', type: 'owner', roles: ['sysadmin'], display_name: displayName, birthyear,
      },
      [`users/${username}/account/login.yml`]: {
        password_hash: passwordDigest, invite_token: null, invited_by: null, invited_at: null, last_login: null,
      },
    };
    for (const [relative, value] of Object.entries(files)) saveYamlToPathAtomic(at(path.join(build, relative)), value, { durable: true });
    this.onStep?.('built');
    saveYamlToPathAtomic(at(SETUP_MARKER), { startedAt: this.clock() }, { durable: true });
    this.onStep?.('marked');
    for (const folder of ['users', 'household']) {
      // Left by an interrupted run. Set aside rather than deleted.
      if (dirExists(at(folder))) {
        const aside = at(path.join(SETUP_WORK_DIR, `set-aside-${this.clock()}`));
        ensureDir(aside);
        renameFile(at(folder), path.join(aside, folder), { durable: true });
      }
      renameFile(at(path.join(build, folder)), at(folder), { durable: true });
      this.onStep?.(folder);
    }
    ensureDir(at('system'));
    renameFile(at(path.join(build, 'system-config')), at(path.join('system', 'config')), { durable: true });
    // Only after the claim commits. Neither record may make a damaged
    // installation eligible for a new claim or change an existing station.
    saveYamlToPathAtomic(at('system/auth/iam-rollout.yml'), { enabled: false, warn: true }, { durable: true });
    saveYamlToPathAtomic(at('system/setup/apps.yml'), {
      version: 1, apps: {}, onboarding: { step: 'services', interests: [] },
    }, { durable: true });
    this.onStep?.('config');
    // Keep the work folder only when it holds files set aside from an earlier run.
    const keep = readDirectory(at(SETUP_WORK_DIR)).some(name => name.startsWith('set-aside-'));
    deleteDir(at(keep ? build : SETUP_WORK_DIR));
  }
}
