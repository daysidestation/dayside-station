// Every household app config has a versioned example in the demo household,
// so a fresh install seeded from __docs/configuration/demo/ configures every
// app. Adding an app to the registry without an example fails here.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { HOUSEHOLD_APP_CONFIGS } from '../../../shared/contracts/householdConfig.mjs';

const DEMO = path.resolve(import.meta.dirname, '../../../__docs/configuration/demo/data');

// No example file, on purpose. A new app belongs in the template, not here.
const WITHOUT_EXAMPLE = {
  economy: 'written by the demo generator (tools/config/demo/household/coins.mjs)',
  school: 'written by the demo generator (tools/config/demo/school.mjs)',
  'state-gates': 'the built-in policy applies; a copy here would replace it and go stale',
  'audio-mix': 'optional; the code defaults apply',
  'demo-station': 'the address of a demo, which the demo itself does not need',
  'home-assistant-bridge': 'optional; needs Home Assistant',
  'supervisor-presence': 'optional; needs a presence source',
};

function allExamples(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return allExamples(p);
    return e.name.endsWith('.example.yml') ? [p] : [];
  });
}

describe('demo household example configs', () => {
  it.each(Object.entries(HOUSEHOLD_APP_CONFIGS).filter(([app]) => !WITHOUT_EXAMPLE[app]))('%s has an example at household/%s.example.yml', (_app, rel) => {
    expect(fs.existsSync(path.join(DEMO, 'household', `${rel}.example.yml`))).toBe(true);
  });

  it('lists only registered apps that still have no example', () => {
    for (const app of Object.keys(WITHOUT_EXAMPLE)) {
      expect(HOUSEHOLD_APP_CONFIGS).toHaveProperty([app]);
      expect(fs.existsSync(path.join(DEMO, 'household', `${HOUSEHOLD_APP_CONFIGS[app]}.example.yml`)), app).toBe(false);
    }
  });

  it('every example parses as YAML once its variables are filled in', () => {
    for (const file of allExamples(DEMO)) {
      const text = fs.readFileSync(file, 'utf8').replace(/\{\{([A-Z_][A-Z0-9_]*)\}\}/g, (_m, name) => `sample-${name.toLowerCase()}`);
      expect(() => yaml.load(text), path.relative(DEMO, file)).not.toThrow();
    }
  });

  it('every variable an example uses is documented in the demo README', () => {
    const readme = fs.readFileSync(path.join(DEMO, '..', 'README.md'), 'utf8');
    const used = new Set();
    for (const file of allExamples(DEMO)) {
      for (const m of fs.readFileSync(file, 'utf8').matchAll(/\{\{([A-Z_][A-Z0-9_]*)\}\}/g)) used.add(m[1]);
    }
    const undocumented = [...used].filter((v) => !readme.includes(`\`${v}\``));
    expect(undocumented).toEqual([]);
  });
});
