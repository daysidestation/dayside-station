#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import yaml from 'js-yaml';
import { loadYaml, readFile, writeFileExclusive } from '../../__backend/src/0_system/utils/FileIO.mjs';
import { INSTALLED_STATE_GATES_POLICY } from '../../__backend/src/5_composition/modules/installedStateGatesPolicy.mjs';
import { YamlStateGatesPolicySource } from '../../__capabilities/state-gates/server/adapters/config/YamlStateGatesPolicySource.mjs';
import { PolicyGraph } from '../../__capabilities/state-gates/server/domain/aggregates/PolicyGraph.mjs';

const CAPABILITY = 'fitness.reflex-ball';

/**
 * Add only Reflex Ball's entitlement (the Skyline games' school-day gate) to a
 * household's authored State Gates policy. The authored policy stays the
 * household's authority: other entries are untouched, a different existing
 * entry is a conflict, and the revision goes up so the candidate activates.
 */
export function addReflexBallPolicy(input) {
  if (input?.schema !== 'dayside.state-gates-policy/v1' || !Number.isSafeInteger(input.policy_revision) || input.policy_revision < 1) {
    throw new TypeError('Valid State Gates policy required');
  }
  const wanted = INSTALLED_STATE_GATES_POLICY.entitlements[CAPABILITY];
  if (!input.gates?.[wanted.gate]) throw new Error(`Reflex Ball policy needs the ${wanted.gate} gate`);
  const output = structuredClone(input);
  output.entitlements ??= {};
  const existing = output.entitlements[CAPABILITY];
  if (existing !== undefined) {
    if (!isDeepStrictEqual(existing, wanted)) throw new Error(`Reflex Ball policy conflict: entitlements.${CAPABILITY}`);
    return output;
  }
  output.entitlements[CAPABILITY] = structuredClone(wanted);
  output.policy_revision = input.policy_revision + 1;
  return output;
}

export async function prepareReflexBallPolicy({ inputPath, outputPath, validationContext }) {
  const output = addReflexBallPolicy(loadYaml(inputPath));
  const candidate = await new YamlStateGatesPolicySource({ load: async () => output }).loadCandidate('migration');
  PolicyGraph.create(candidate, validationContext);
  writeFileExclusive(outputPath, yaml.dump(output, { noRefs: true, lineWidth: 120 }));
  return output;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [inputPath, outputPath, statePath] = process.argv.slice(2);
  if (!inputPath || !outputPath || !statePath) throw new Error('Usage: migrate-fitness-reflex-ball-policy.mjs INPUT.yml NEW_OUTPUT.yml CURRENT_STATE.json');
  const state = JSON.parse(readFile(statePath));
  const validationContext = (state.projection ?? state).activeValidationContext;
  if (!validationContext) throw new Error('Active household validation context required');
  const output = await prepareReflexBallPolicy({ inputPath, outputPath, validationContext });
  process.stdout.write(`Prepared policy revision ${output.policy_revision}; source unchanged; activation required.\n`);
}
