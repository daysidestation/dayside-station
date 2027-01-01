import type { Context, Outcome } from '../types.ts';
import { initializer } from './pilot-source.ts';

const registry='shared/contracts/householdConfig.mjs';
function literals(ctx:Context,name:string) {
  const init=initializer(ctx,registry,name);
  if (init.type!=='CallExpression' || init.callee.type!=='MemberExpression' || init.callee.computed ||
    init.callee.object.type!=='Identifier' || init.callee.object.name!=='Object' ||
    init.callee.property.type!=='Identifier' || init.callee.property.name!=='freeze' ||
    init.arguments.length!==1 || init.arguments[0].type!=='ObjectExpression')
    throw new Error('Expected a frozen literal map in '+name);
  const map=new Map<string,string>();
  for (const prop of init.arguments[0].properties) {
    if (prop.type!=='ObjectProperty'||prop.computed || (prop.key.type!=='Identifier' && prop.key.type!=='StringLiteral') ||
      prop.value.type!=='StringLiteral') throw new Error('Use literal string values in '+name);
    const key=prop.key.type==='Identifier'?prop.key.name:prop.key.value;
    if (map.has(key)) throw new Error('Duplicate '+key+' in '+name);
    map.set(key,prop.value.value);
  }
  return map;
}

export function check(ctx:Context):Outcome[] {
  const locations=literals(ctx,'HOUSEHOLD_APP_CONFIGS');
  const decisions=literals(ctx,'HOUSEHOLD_APP_CONFIG_ADMIN_ACCESS');
  const out:Outcome={kind:'configuration',registered:[...locations.values()],discovered:[],findings:[],staleAdvisory:true,
    limits:['Counts compare app templates with registered locations. Optional files can lack templates. Device and screen setup use separate loaders.',
      'Runtime checks cover document roots and selected fields. Check owner-specific defaults and inheritance separately.']};
  for (const path of ctx.files) {
    const file=/^__config\/templates\/household\/(.+)\.example\.ya?ml$/.exec(path)?.[1];
    if (!file || file==='hardware/devices' || file.startsWith('screens/')) continue;
    out.discovered.push(file);
  }
  for (const [app,rel] of locations) {
    if (!/^[a-z][a-z0-9-]*$/.test(app) || !/^[a-z0-9-]+(?:\/[a-z0-9-]+)+$/.test(rel) || /^(auth|config)\//.test(rel))
      out.findings.push({subject:app,path:registry,code:'path',message:'Invalid household config address '+rel,
        remedy:'Use a domain-relative path without extension, credentials or parent traversal.'});
  }
  for (const subject of new Set([...out.registered,...decisions.keys()])) {
    if (!out.registered.includes(subject) || !['none','read','write'].includes(decisions.get(subject) ?? ''))
      out.findings.push({subject,path:registry,code:'editor',message:'Missing, invalid or obsolete Admin decision.',
        remedy:'Review the exact path separately and record none, read or write. Remove retired decisions.'});
  }
  return [out];
}
