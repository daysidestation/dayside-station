import { isDeepStrictEqual } from 'node:util';
import { Ajv } from 'ajv';
import { parseDocument } from 'yaml';
import type { Catalog, Checker, Context, Exception, Finding, Outcome, Policy } from './types.ts';

const text = { type: 'string', pattern: '\\S' };
const version = { type: 'integer', minimum: 1 };
const key = { type:'string', pattern:'^[a-z][a-z0-9.-]*$' };
const record = (properties:Record<string,unknown>) =>
  ({ type:'object', additionalProperties:false, properties, required:Object.keys(properties) });
const list = (items:object) => ({type:'array',items});
const exceptions = list(record({
  policy:key, version, code:text, subject:text, path:text, owner:text, approver:text, reason:text, repair:text,
  expires: {type:'string', pattern:'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'},
}));
const ajv = new Ajv({strict:true,allErrors:true});
const validate = ajv.compile<Catalog>(record({
  policies:{...list(record({kind:key, id:key, version, owner:text, reason:text, registry:text,
    mode:{enum:['off','warn','block']}, checker:key})),minItems:1},
  baseline:exceptions, waivers:exceptions
}));

export const catalogPath = '__contracts/governance.yml';

function unique(ids:string[], name:string) {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) throw new Error('Duplicate ' + name + ': ' + id);
    seen.add(id);
  }
}

function identity(policy:Policy, issue:Finding) {
  return JSON.stringify([policy.id,policy.version,issue.subject,issue.code,issue.path]);
}
function exceptionId(entry:Exception) {
  return JSON.stringify([entry.policy,entry.version,entry.subject,entry.code,entry.path]);
}

export function readCatalog(source:string): Catalog {
  const doc = parseDocument(source,{uniqueKeys:true,resolveKnownTags:false,prettyErrors:false});
  if (doc.errors.length || doc.warnings.length) throw new Error('Invalid governance YAML: ' + (doc.errors[0] ?? doc.warnings[0]).message);
  const data:unknown = doc.toJS({maxAliasCount:0});
  if (!validate(data)) throw new Error('Invalid governance catalog: ' + ajv.errorsText(validate.errors));
  unique(data.policies.map(p=>p.kind),'kind');
  unique(data.policies.map(p=>p.id),'policy');
  const entries = [...data.baseline,...data.waivers];
  unique(entries.map(exceptionId),'exception');
  for (const e of entries) {
    const policy = data.policies.find(p=>p.id===e.policy && p.version===e.version);
    const expiry = Date.parse(e.expires);
    if (!policy || policy.mode==='off' || e.owner.trim()===e.approver.trim() ||
        !Number.isFinite(expiry) || new Date(expiry).toISOString().slice(0,10)!==e.expires) {
      throw new Error('Invalid policy, reviewer or expiry for ' + e.subject);
    }
  }
  return data;
}

/** Never accept a relaxation or a newly granted exception from the change under review. */
export function compareCatalogs(base: Catalog, next: Catalog) {
  const problems:string[] = [];
  const modes = ['off','warn','block'];
  for (const prior of base.policies) {
    const candidate = next.policies.find(p=>p.id===prior.id);
    if (!candidate || candidate.kind!==prior.kind || candidate.checker!==prior.checker ||
        candidate.registry!==prior.registry || candidate.version<prior.version ||
        modes.indexOf(candidate.mode)<modes.indexOf(prior.mode)) {
      problems.push(prior.id + ' disappeared, changed coverage or weakened. Restore the trusted policy.');
    }
  }
  for (const key of ['baseline','waivers'] as const) {
    for (const item of next[key]) {
      if (!base[key].some(old=>isDeepStrictEqual(item,old)))
        problems.push(item.subject + ': a change cannot approve its own ' + key + ' entry.');
    }
  }
  return problems;
}

type Diagnostic = Finding & { disposition:'new'|'baseline'|'waiver'|'advisory'|'expired'|'obsolete' };
type Result = Policy & {
  status:'off'|'pass'|'warn'|'block'|'incomplete';
  discovered:number;
  registered:number;
  findings:Diagnostic[];
  reviewedAbsent?:string[];
  limits:string[];
};
export type Report = {blocked:boolean;results:Result[]};

function reconcile(policy:Policy, out:Outcome): Finding[] {
  const findings = [...out.findings];
  for (const f of findings) {
    if (![f.subject,f.path,f.message,f.remedy].every(v=>typeof v==='string' && v.trim()) ||
        (f.advisory!==undefined && typeof f.advisory!=='boolean')) throw new Error('Malformed finding');
  }
  function index(ids:string[], side:string) {
    if (!Array.isArray(ids)) throw new Error('Missing ' + side + ' inventory');
    const seen = new Set<string>();
    for (const subject of ids) {
      if (typeof subject!=='string' || !subject.trim()) throw new Error('Empty ' + side + ' identity');
      if (seen.has(subject)) findings.push({subject,code:'duplicate',path:policy.registry,
        message:'Duplicate ' + side + ' identity.',remedy:'Keep one authoritative entry per identity.'});
      seen.add(subject);
    }
    return seen;
  }
  const found = index(out.discovered,'discovered');
  const declared = index(out.registered,'registered');
  // A publication is observable, but only its owners can confirm that a
  // business-event contract is needed. Live permissions still require a row.
  const missing = new Set(findings.filter(f => f.code === 'missing' && (
    !f.advisory || policy.mode === 'warn' ||
    (policy.kind === 'event' && policy.checker === 'topics' && f.inference === 'cross-owner-event')
  )).map(f => f.subject));
  for (const subject of found) if (!declared.has(subject) && !missing.has(subject)) findings.push({
    subject,path:policy.registry,code:'missing',message:'Discovered without a matching registration.',
    remedy:'Review the owner declaration and regenerate the registry if applicable.'});
  const reviewed = new Set(out.reviewedAbsent);
  if (reviewed.size) {
    if (policy.kind !== 'configuration' || policy.checker !== 'configuration' || !out.staleAdvisory)
      throw new Error('Only configuration can report reviewed setup omissions.');
    for (const id of reviewed) if (!declared.has(id) || found.has(id))
      throw new Error('Invalid reviewed setup omission for ' + id);
  }
  // An advisory inventory can explain a missing match in its own terms.
  // A blocking inventory still requires every declared subject to be found.
  for (const subject of declared) if (!found.has(subject) && !reviewed.has(subject) && !(out.staleAdvisory &&
    out.findings.some(f=>f.subject===subject && ((f.code==='stale' && f.advisory) ||
      (policy.kind==='configuration' && f.code==='setup' && !f.advisory))))) findings.push({
    subject,path:policy.registry,code:'stale',message:'Registration has no discovered implementation.',
    advisory:out.staleAdvisory,
    remedy:out.staleAdvisory ? 'Review dynamic references and run full checks before removal.' :
      'Restore the implementation or review its removal and migrate consumers.'});
  return findings;
}

export function evaluate(ctx:Context, catalog:Catalog, readers:Record<string,Checker>, now=Date.now()):Report {
  const cache = new Map<string, Outcome[] | Error>();
  const results:Result[] = [];
  for (const policy of catalog.policies) {
    const result:Result = {...policy,status:'off',discovered:0,registered:0,findings:[],limits:[]};
    results.push(result);
    if (policy.mode==='off') continue;
    try {
      if (!Object.hasOwn(readers,policy.checker)) throw new Error('Missing checker ' + policy.checker);
      if (!cache.has(policy.checker)) {
        try {
          const outcomes = readers[policy.checker](ctx);
          unique(outcomes.map(x=>x.kind),'checker outcome');
          for (const outcome of outcomes) {
            if (!catalog.policies.some(p=>p.kind===outcome.kind && p.checker===policy.checker))
              throw new Error('Unregistered result ' + outcome.kind);
          }
          cache.set(policy.checker,outcomes);
        } catch (error) { cache.set(policy.checker,error instanceof Error ? error : new Error('Checker failed')); }
      }
      const batch = cache.get(policy.checker);
      if (batch instanceof Error) throw batch;
      const outcome = batch?.find(o=>o.kind===policy.kind);
      if (!outcome) throw new Error('Missing result for ' + policy.kind);
      const issues = reconcile(policy,outcome);
      if (policy.mode==='block' && !outcome.discovered.length && !outcome.registered.length)
        throw new Error('Empty mandatory inventory for '+policy.kind+'. Check the discovery roots and registry.');
      result.discovered=outcome.discovered.length;
      result.registered=outcome.registered.length;
      result.limits=outcome.limits ?? [];
      if (outcome.reviewedAbsent) result.reviewedAbsent = outcome.reviewedAbsent;
      const remaining = new Map<string,{entry:Exception;disposition:'baseline'|'waiver'}>();
      for (const [list, disposition] of [[catalog.baseline,'baseline'],[catalog.waivers,'waiver']] as const) {
        for (const entry of list) if (entry.policy===policy.id) remaining.set(exceptionId(entry),{entry,disposition});
      }
      for (const issue of issues) {
        const id=identity(policy,issue);
        // Coverage, authorization and preservation failures are never eligible for exceptions.
        const eligible=issue.code?.startsWith('legacy-') && !issue.advisory;
        const match=eligible ? remaining.get(id) : undefined;
        if (match) remaining.delete(id);
        const disposition=issue.advisory ? 'advisory' : !match ? 'new' :
          Date.parse(match.entry.expires)<=now ? 'expired' : match.disposition;
        result.findings.push({...issue,disposition});
      }
      for (const {entry} of remaining.values()) result.findings.push({
        subject:entry.subject,path:entry.path,code:entry.code,disposition:'obsolete',
        message:'Exception does not match an eligible active finding.',
        remedy:'Verify the repair and drop the exception. Check discovery before retiring it.'});
      const failed=result.findings.some(f=>['new','expired','obsolete'].includes(f.disposition));
      result.status=failed && policy.mode==='block' ? 'block' : result.findings.length ? 'warn' : 'pass';
    } catch (error) {
      result.status='incomplete';
      result.findings.push({subject:policy.kind,code:'checker-failed',path:policy.registry,
        message:error instanceof Error ? error.message : 'Checker failed',disposition:'new',
        remedy:'Restore the checker and its inputs. Rerun until coverage is complete.'});
    }
  }
  return {results,blocked:results.some(r=>r.status==='block'||(r.status==='incomplete' && r.mode==='block'))};
}
