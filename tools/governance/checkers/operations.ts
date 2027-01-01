import { load } from 'js-yaml';
import { registryPath, registryEntries, registeredSources } from '../../../__backend/src/0_system/config/apiRegistry.mjs';
import { normalize, regressions } from '../../../scripts/access/docs/model.mjs';
import type { Context, Finding, Outcome } from '../types.ts';

type Operation = {id:string;owner:string;channel:string;operation:string};
// Inspect the first subject across mount boundaries and Express optional
// children (e.g. admin{/:id}). Keep the literal identity for legacy comparison.
const audienceFirst = /^\S+\s+\/+api\/+v[0-9]+\/+(?:admin|dev)(?:\{?\/|$)/i;
export function reviewAddress(row:Operation):Finding|undefined {
  if (row.channel!=='http' || !audienceFirst.test(row.operation)) return;
  return {
    subject:row.id, path:row.owner+'/api.contract.yml', code:'audience-first', advisory:true,
    message:row.operation+' leads with the caller role.',
    remedy:'Lead with the owner’s subject. Keep permission checks explicit and verify clients and aliases before moving a route.',
  };
}

// Restrict near-matches to the owner roots accepted by the native registry.
// Examples, fixtures and unrelated files elsewhere are not owner declarations.
const ownerFile = /^(__backend|frontend|tools|__capabilities\/[^/]+|__app_modules\/[^/]+\/[^/]+)\/([^/]+)$/;
const contractName = /^api[._-]?contracts?\.(?:ya?ml|json)$/i;

function discover(ctx: Context, out: Outcome) {
  const registered = new Set(out.registered);
  for (const path of ctx.files) {
    if (/(^|\/)api\.contract\.yml$/.test(path)) {
      out.discovered.push(path);
      if (!registered.has(path)) out.findings.push({subject:path, path, code:'missing',
        message:'Owner contract is absent from the API index.',
        remedy:'Add its owner and source together in '+registryPath+'.'});
      continue;
    }
    const match=ownerFile.exec(path);
    const index=path!==registryPath && /^__contracts\/api[._-]?manifest\.ya?ml$/i.test(path);
    if (!index && !match) continue;
    const expected=index ? registryPath : match![1]+'/api.contract.yml';
    if (index || contractName.test(match![2])) out.findings.push({subject:path, path, code:'contract-filename',
      message:'The API loader ignores this filename.', remedy:'Keep a single declaration at '+expected+'.'});
    else if (match![2]==='api.contract.test.mjs' && !ctx.files.has(expected)) out.findings.push({
      subject:expected, path, code:'orphan-contract-test', message:'Owner contract test has no matching declaration.',
      remedy:'Restore '+expected+' and its index entry, or retire the test with the operation.'});
  }
}

type Manifest = {owner:string; permissions:{id:string}[]};
type Row = Operation & {access:string; action:string|null; additionalActions?:string[]};

export function check(ctx: Context): Outcome[] {
  const sources: Map<string,string> = registeredSources(registryEntries(load(ctx.read(registryPath))), undefined);
  const outcome: Outcome = {
    kind: 'operation', discovered: [], registered: [...sources.values()], findings: [],
    limits: ['Counts are owner contracts. Verify installed routes, caller compatibility and grants separately.'],
  };
  discover(ctx,outcome);
  const manifests:Manifest[] = [];
  for (const [owner, path] of sources) {
    if (!ctx.files.has(path)) continue;
    let manifest: Manifest|null;
    try { manifest = load(ctx.read(path)) as Manifest|null; }
    catch {
      outcome.findings.push({subject:owner,path,code:'contract-yaml',message:'Could not read the API contract.',
        remedy:'Repair the YAML syntax and check duplicate keys in this file.'});
      continue;
    }
    if (manifest?.owner !== owner) {
      outcome.findings.push({subject:owner, path, code:'invalid-contract',
        message:'Contract owner does not match the native registry.', remedy:'Set owner to '+owner+'.'});
    } else manifests.push(manifest);
  }

  // Use the same schema, grouped expansion and variant identities as installed documentation.
  let rows:Row[];
  try { rows=normalize(manifests); }
  catch (error) {
    const message=(error as Error).message;
    const owner=manifests.find(m=>message.startsWith(m.owner+':'))?.owner;
    outcome.findings.push({subject:owner ?? registryPath, path:owner ? sources.get(owner)! : registryPath,
      code:'invalid-contract',message,remedy:'Check the API contract schema and give each operation variant a unique ID.'});
    outcome.limits!.push('Native expansion failed. Access, documentation and address checks are incomplete.');
    return [outcome];
  }
  // The native documentation baseline is empty. Never accept candidate allowances here.
  for (const {owner,id,dimension} of regressions(rows,[])) {
    const access=dimension==='IAM';
    outcome.findings.push({subject:id,path:sources.get(owner)!,code:access?'unresolved':'missing-decision',
      message:access?'Unresolved scaffold access.':'Missing '+dimension+' decision.',
      remedy:access?'Review the permission and choose protected, public or refused access.':
        'Complete '+dimension+' for this operation in the owner contract.'});
  }
  const permissions=new Set<string>();
  for (const {owner,permissions:entries} of manifests) for (const {id} of entries) {
    if (permissions.has(id)) outcome.findings.push({subject:id,path:sources.get(owner)!,code:'duplicate-permission',
      message:'Duplicate permission ID.',remedy:'Keep one canonical definition and review any shared reference.'});
    permissions.add(id);
  }
  // Only identities already present at the destination can be compatibility addresses.
  // Reuse the native expansion for grouped and variant operations. Never accept
  // a candidate-provided list of old names.
  const prior = new Map<string,Set<string>>();
  const identity = (row: Operation) => JSON.stringify([row.owner, row.id, row.channel, row.operation]);
  for (const row of rows) {
    if (row.access==='protected') for (const id of [row.action,...row.additionalActions ?? []]) {
      if (id && !permissions.has(id)) outcome.findings.push({subject:row.id,path:sources.get(row.owner)!,code:'unknown-action',
        message:'No permission declaration for '+id+'.',remedy:'Check the action ID and its owning permission contract.'});
    }
    const issue=reviewAddress(row);
    if (!issue) continue;
    if (ctx.previous && (!ctx.changed || ctx.changed.has(issue.path))) {
      if (!prior.has(issue.path)) {
        const old:Operation[] = ctx.previous.files.has(issue.path)
          ? normalize([load(ctx.previous.read(issue.path))]) : [];
        prior.set(issue.path, new Set(old.map(identity)));
      }
      issue.advisory = prior.get(issue.path)!.has(identity(row));
      if (!issue.advisory) issue.remedy = 'Use a subject-first address for the new operation. Keep roles in its permission policy.';
    }
    outcome.findings.push(issue);
  }
  outcome.limits!.push(`Expanded ${rows.length} operation variants. `+'New audience-first addresses block. Existing addresses require caller and compatibility review.');
  return [outcome];
}
