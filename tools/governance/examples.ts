import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { load } from 'js-yaml';

// The guide uses these real owners as examples. Pick up every registered
// record suite automatically, including suites added after this guide.
const fixtures = [
  '__app_modules/money/economy/api.contract.test.mjs',
  '__app_modules/household/homeline/api.contract.test.mjs',
  'frontend/api.contract.test.mjs',
  'tests/unit/registration',
  '__config/templates/optional-configs.test.mjs',
  '__config/templates/app-intakes.test.mjs',
  'tests/isolated/composition/householdConfigWarnings.test.mjs',
  'tests/unit/applications/admin/yamlConfigFileService.test.mjs',
  '__app_modules/learning/study/browser/StudyApp.test.jsx',
  'frontend/src/lib/ui/DataSlot.test.jsx',
  '__app_modules/household/showrunner/browser/ShowrunnerApp.test.jsx',
  '__backend/src/5_composition/features.test.mjs',
  'tests/isolated/adapter/persistence/yaml/YamlFinanceDatastore.test.mjs',
  'tests/isolated/assembly/infrastructure/eventbus/EventBusImpl.test.mjs',
  'tests/isolated/api/access/liveTopics.test.mjs',
  '__backend/src/1_adapters/devices/pageHands.test.mjs',
  'tests/unit/device/cutover.test.mjs',
  'tests/unit/device/parity.test.mjs',
  'frontend/src/modules/Admin/Household/AppSetup.test.jsx',
  '__backend/src/5_composition/appSetup.test.mjs',
  '__config/templates/device-intakes.test.mjs',
  'shared/contracts/householdConfig.test.mjs',
];
type RecordCases = { test: string; cases: {compatibility: string; recovery: string} };
type Suite = { name: string; assertionResults: {title: string; status: string}[] };

export function verifyRecordCases(records: RecordCases[], suites: Suite[]) {
  for (const record of records) {
    const results = suites.filter(s => resolve(s.name) === resolve(record.test)).flatMap(s => s.assertionResults);
    for (const title of Object.values(record.cases)) {
      const matches = results.filter(r => r.title === title);
      if (matches.length !== 1 || matches[0].status !== 'passed') {
        throw new Error(`${record.test} must run and pass exactly one case named "${title}".`);
      }
    }
  }
}

function run() {
  const read = (path: string) => load(readFileSync(path, 'utf8'));
  const index = read('__contracts/records.yml') as {records: string[]};
  const records = index.records.map(path => read(path) as RecordCases);
  const suites = new Set([...fixtures, ...records.map(record => record.test)]);
  const dir = mkdtempSync(join(tmpdir(), 'governance-examples-'));
  try {
    const report = join(dir, 'results.json');
    const result = spawnSync(process.execPath, [
      'node_modules/vitest/vitest.mjs', 'run', '--config', 'tests/_infrastructure/config/vitest.config.mjs',
      ...suites, '--reporter=default', '--reporter=json', '--outputFile.json=' + report,
    ], {stdio: 'inherit'});
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error('Example suites failed.');
    verifyRecordCases(records, JSON.parse(readFileSync(report, 'utf8')).testResults);
    console.log(`Verified compatibility and recovery for ${records.length} registered record contracts.`);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) run();
