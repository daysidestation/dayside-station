import { catalogPath, compareCatalogs, evaluate, readCatalog } from './runner.ts';
import type { Checker, Context } from './types.ts';

export function history(base:Context, candidate:Context) {
  const next = readCatalog(candidate.read(catalogPath));
  const trusted = base.files.has(catalogPath) ? readCatalog(base.read(catalogPath)) :
    {policies:[],baseline:[],waivers:[]};
  return compareCatalogs(trusted, next);
}

export function audit(base:Context, ctx:Context, checkers:Record<string,Checker>) {
  const start=performance.now();
  const problems=history(base,ctx);
  const catalog=readCatalog(ctx.read(catalogPath));
  for (const checker of Object.keys(checkers)) {
    if (!catalog.policies.some(policy=>policy.checker===checker))
      problems.push('Missing catalog entry for ' + checker + '. Restore the checker assignment.');
  }
  for (const policy of catalog.policies) {
    const script='tools/governance/checkers/'+policy.checker+'.ts';
    for (const path of [policy.registry,script]) {
      if (!ctx.files.has(path)) problems.push(policy.id+' requires '+path+'. Restore the missing file.');
    }
  }
  const {results,blocked}=evaluate(ctx,catalog,checkers);
  return {
    blocked:blocked || problems.length>0,
    problems, results: results.map(result => ({
      ...result,
      guide: '__docs/reference/core/governance.md#' + result.kind,
      counts: {
        violations: result.findings.filter(f => ['new','expired','obsolete'].includes(f.disposition)).length,
        advisories: result.findings.filter(f => f.disposition === 'advisory').length,
      },
    })), baseline:catalog.baseline, waivers:catalog.waivers,
    full:ctx.full, elapsedMs:Math.round(performance.now()-start),
  };
}

function describe({violations, advisories}: {violations:number; advisories:number}) {
  return violations + (violations === 1 ? ' violation, ' : ' violations, ') +
    advisories + (advisories === 1 ? ' advisory' : ' advisories');
}

export function format(report:ReturnType<typeof audit>):string {
  const lines=['Architecture governance ('+(report.full?'full':'focused')+'). Counts show discovered / registered.'];
  const total = {violations:0, advisories:0};
  for (const result of report.results) {
    total.violations += result.counts.violations;
    total.advisories += result.counts.advisories;
    const {status,id,owner,discovered,registered,findings,limits}=result;
    lines.push(`[${status}] ${id}  ${discovered} / ${registered}  ${owner}  (mode ${result.mode}, ${describe(result.counts)})`);
    lines.push('  '+result.reason+' See '+result.guide);
    for (const limit of limits) lines.push('  '+limit);
    const visible = status==='block' || status==='incomplete' ? findings : findings.slice(0,3);
    for (const issue of visible) lines.push(
      `  ${issue.disposition} ${issue.code ?? id} · ${issue.subject} · ${issue.path} (${issue.owner ?? owner})`,
      '    '+issue.message+' '+issue.remedy);
    if (visible.length<findings.length) lines.push(`  ${findings.length-visible.length} more in --json`);
  }
  lines.push('Findings across policies: ' + describe(total) + '.');
  lines.push(`Baseline ${report.baseline.length}, waivers ${report.waivers.length}`);
  for (const item of [...report.baseline,...report.waivers])
    lines.push(`  ${item.policy} ${item.subject} · ${item.path} · ${item.owner} · ${item.reason} · expires ${item.expires} · ${item.repair}`);

  for (const message of report.problems) lines.push('[blocked] '+message);
  const incomplete=report.results.filter(r=>r.status==='off'||r.status==='incomplete').length;
  const warnings=report.results.filter(r=>r.status==='warn').length;
  lines.push(`Governance ${report.blocked?'blocked':'finished'} in ${report.elapsedMs} ms. ${report.results.length} policies, ${warnings} with warnings, ${incomplete} unchecked.`);
  return lines.join('\n');
}
