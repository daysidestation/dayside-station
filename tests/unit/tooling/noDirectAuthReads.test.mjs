import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

// Direct access to a credential file under an auth/ directory.
//   - a literal path:                 system/auth/openai.yml, `${dir}/auth/${name}.yml`
//   - a DataService read:             dataService.user.read('auth/freshrss', ...)
//   - a path built from segments:     path.join(dir, 'household', 'auth', 'plex')
// auth/login is login STATE (moved to account/login by the migration), kept readable for
// one release as a fallback in the account repositories; it is not a credential file.
// The access policy, its release and rollout records and the activity receipts are kept under
// auth/ too. They say who may do what and hold no credential, so they are read directly.
const AUTH_READ = /auth\/(?!(?:login|access|iam-release|iam-rollout|activities)\b)[a-z0-9_.-]+\.yml|auth\/\$\{|\bread\(\s*['"`]auth\/(?!(?:login|access|iam-release|iam-rollout|activities)\b)|,\s*['"`]auth['"`]\s*(?:,(?!\s*['"`](?:status|activities))|\))/;

const EXCLUDED = [
  /^__backend\/src\/1_adapters\/secrets\//,
  /^tools\/cli\/secrets\.cli\.mjs$/,
  /^tools\/cli\/secrets\//,
  /^tools\/scripts\/migrate-auth-state-out-of-auth\.mjs$/,
  /\.(test|spec)\./,
  // The secret-scan hooks look the FKB password up through the provider first and fall
  // back to the plain file on a checkout/build that predates the provider CLI; the
  // fallback names the file on purpose.
  /^tools\/scripts\/git-hooks\/pre-push$/,
  /^\.claude\/hooks\/secret-guard\.sh$/,
  // Validates the auth/ file tree by design (it walks the directories).
  /^tools\/cli\/auth-validator\.cli\.mjs$/,
  // Decides whether the data folder is empty: it lists file names and opens none of them.
  /^__backend\/src\/0_system\/boot\/emptyInstall\.mjs$/,
  // These write the credentials of an invented household in a temporary folder.
  /^scripts\/(access\/(preflight|differential)|harness)\//,
  /^tests\/isolated\/api\/access\/_unscopedHousehold\.mjs$/,
  /^tests\/isolated\/e2e\/iamAdminFixture\.mjs$/,
  // Writes that household's reviewed list of phones, which is empty.
  /^tests\/_lib\/emptyFleetReview\.mjs$/,
  // These seed and retake the data folder of the invented demo household. Its credentials are
  // made up (`demo-<name>`), and the retake only asks whether the sign-in files are there.
  /^tools\/config\/demo\//,
  // A list of host names nobody may claim; one of them is the word "auth". It opens no file.
  /^__capabilities\/connectivity\/services\/names\/NameService\.mjs$/,
  /^__docs\//,
  /\.md$/,
  /^\.superpowers\//,
  /^\.claude\/worktrees\//,
];

function trackedFiles() {
  return execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n')
    .filter(Boolean);
}

describe('no direct auth-file reads', () => {
  it('every credential read goes through the secrets provider', () => {
    const hits = [];
    for (const rel of trackedFiles()) {
      if (EXCLUDED.some((re) => re.test(rel))) continue;
      let text;
      try { text = readFileSync(path.join(ROOT, rel), 'utf8'); } catch { continue; }
      if (text.includes('\0')) continue;
      text.split('\n').forEach((line, i) => {
        if (AUTH_READ.test(line)) hits.push(`${rel}:${i + 1}`);
      });
    }
    expect(hits.length, `direct auth-file access (${hits.length}):\n${hits.join('\n')}`).toBe(0);
  });
});
