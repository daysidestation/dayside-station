import { load } from 'js-yaml';
import { registryPath, registryEntries, registeredSources } from '../../../__backend/src/0_system/config/apiRegistry.mjs';
import { normalize } from '../../../scripts/access/docs/model.mjs';
import type { Context, Finding, Outcome } from '../types.ts';

type Operation = {id:string;owner:string;channel:string;operation:string};
export function reviewAddress(row:Operation):Finding|undefined {
  if (row.channel!=='http' || !/^[A-Z]+ \/api\/v[0-9]+\/admin(?:\/|$)/.test(row.operation)) return;
  return {
    subject:row.id, path:row.owner+'/api.contract.yml', code:'audience-first', advisory:true,
    message:row.operation+' leads with the caller role.',
    remedy:'Lead with the owner’s subject. Keep permission checks explicit and verify clients and aliases before moving a route.',
  };
}

export function check(ctx: Context): Outcome[] {
  const sources: Map<string,string> = registeredSources(registryEntries(load(ctx.read(registryPath))), undefined);
  const outcome: Outcome = {
    kind: 'operation',
    discovered: [...ctx.files].filter(file => /(^|\/)api\.contract\.yml$/.test(file)),
    registered: [...sources.values()], findings: [],
    limits: ['Counts are owner contracts. Verify installed routes, caller compatibility and grants separately.'],
  };
  const manifests = [];
  for (const [owner, path] of sources) {
    if (!ctx.files.has(path)) continue;
    let manifest: { owner?: unknown; version?: unknown; operations?: unknown } | null;
    try { manifest = load(ctx.read(path)) as typeof manifest; }
    catch {
      outcome.findings.push({subject:owner,path,code:'contract-yaml',message:'Could not read the API contract.',
        remedy:'Repair the YAML syntax and check duplicate keys in this file.'});
      continue;
    }
    if (manifest?.owner !== owner || manifest?.version !== 1 || !Array.isArray(manifest?.operations)) {
      outcome.findings.push({subject:owner, path, code:'invalid-contract',
        message:'Contract owner, version or operations do not match the native registry.',
        remedy:'Use the owning directory, version 1 and an explicit operations list. Run the API contract checks.'});
    } else manifests.push(manifest);
  }
  if (ctx.full) {
    // Keep native variants, permission validation and identity semantics in one place.
    const rows = normalize(manifests);
    for (const row of rows) {
      const issue=reviewAddress(row);
      if (issue) outcome.findings.push(issue);
    }
    outcome.limits!.push(`Expanded ${rows.length} operation variants. Address migrations require separate review.`);
  } else outcome.limits!.push('Use --full for native operation expansion and duplicate IDs.');
  return [outcome];
}
