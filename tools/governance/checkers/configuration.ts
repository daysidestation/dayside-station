import type { Node } from '@babel/types';
import type { Context, Outcome } from '../types.ts';
import { initializer } from './pilot-source.ts';

const registry='shared/contracts/householdConfig.mjs';
function entries(ctx:Context,name:string) {
  const init=initializer(ctx,registry,name);
  if (init.type!=='CallExpression' || init.callee.type!=='MemberExpression' || init.callee.computed ||
    init.callee.object.type!=='Identifier' || init.callee.object.name!=='Object' ||
    init.callee.property.type!=='Identifier' || init.callee.property.name!=='freeze' ||
    init.arguments.length!==1 || init.arguments[0].type!=='ObjectExpression')
    throw new Error('Expected a frozen literal map in '+name);
  const map=new Map<string,Node>();
  for (const prop of init.arguments[0].properties) {
    if (prop.type!=='ObjectProperty'||prop.computed || (prop.key.type!=='Identifier' && prop.key.type!=='StringLiteral'))
      throw new Error('Use literal keys in '+name);
    const key=prop.key.type==='Identifier'?prop.key.name:prop.key.value;
    if (map.has(key)) throw new Error('Duplicate '+key+' in '+name);
    map.set(key,prop.value);
  }
  return map;
}

function literals(ctx:Context, name:string) {
  const map = new Map<string,string>();
  for (const [key,node] of entries(ctx,name)) {
    if (node.type !== 'StringLiteral') throw new Error('Use literal string values in '+name);
    map.set(key,node.value);
  }
  return map;
}

// Read declarations as data. A review cites a concrete reader or editor for
// this owner. Its rationale still needs human review against that source.
function supported(ctx:Context, node:Node, app:string, cache:Map<string,string>) {
  if (node.type !== 'ObjectExpression' || node.properties.length !== 2) return false;
  const fields = new Map<string,string>();
  for (const field of node.properties) {
    if (field.type !== 'ObjectProperty' || field.computed || field.value.type !== 'StringLiteral') return false;
    const key = field.key;
    if (key.type !== 'Identifier' && key.type !== 'StringLiteral') return false;
    fields.set(key.type === 'Identifier' ? key.name : key.value, field.value.value);
  }
  const reason = fields.get('reason')?.trim();
  const path = fields.get('evidence');
  if (!reason || /^(?:todo|tbd|fixme)\b|^(?:optional|none|n\/a|pending|-)\.?$/i.test(reason)) return false;
  if (!path || !ctx.files.has(path) || !/^(?:__app_modules|__capabilities|__backend\/src|frontend\/src)\/.+\.[cm]?[jt]sx?$/.test(path))
    return false;
  if (!cache.has(path)) cache.set(path,ctx.read(path));
  const source = cache.get(path)!;
  return source.includes("'"+app+"'") || source.includes('"'+app+'"');
}

export function check(ctx:Context):Outcome[] {
  const locations=literals(ctx,'HOUSEHOLD_APP_CONFIGS');
  const decisions=literals(ctx,'HOUSEHOLD_APP_CONFIG_ADMIN_ACCESS');
  const omissions=entries(ctx,'HOUSEHOLD_APP_CONFIG_NO_TEMPLATE');
  const owners=new Map([...locations].map(([app,rel])=>[rel,app]));
  const reviewedAbsent:string[]=[];
  const out:Outcome={kind:'configuration',registered:[...locations.values()],discovered:[],findings:[],staleAdvisory:true,
    reviewedAbsent,
    limits:['Counts compare app templates with registered locations. Device and screen setup use separate loaders.',
      'Runtime checks cover document roots and selected fields. Check owner-specific defaults and inheritance separately.']};
  for (const path of ctx.files) {
    const file=/^__config\/templates\/household\/(.+)\.example\.ya?ml$/.exec(path)?.[1];
    if (!file || file==='hardware/devices' || file.startsWith('screens/')) continue;
    // SetupTemplates loads only .example.yml. The runtime accepts either spelling.
    if (path.endsWith('.yaml')) {
      out.findings.push({subject:file,path,code:'template-extension',
        message:'Setup ignores .example.yaml files.',
        remedy:'Rename this template to '+file+'.example.yml under __config/templates/household/.'});
      continue;
    }
    out.discovered.push(file);
  }
  for (const [app,rel] of locations) {
    if (!/^[a-z][a-z0-9-]*$/.test(app) || !/^[a-z0-9-]+(?:\/[a-z0-9-]+)+$/.test(rel) || /^(auth|config)\//.test(rel))
      out.findings.push({subject:app,path:registry,code:'path',message:'Invalid household config address '+rel,
        remedy:'Use a domain-relative path without extension, credentials or parent traversal.'});
  }
  const examples = new Set(out.discovered);
  const cache = new Map<string,string>();
  for (const subject of new Set([...out.registered,...omissions.keys()])) {
    const app = owners.get(subject);
    const entry = omissions.get(subject);
    if (!app || examples.has(subject)) {
      if (entry) out.findings.push({subject,path:registry,code:'obsolete-setup',
        message:'A no-template decision names a retired path or a path with a setup template.',
        remedy:'Remove this path from HOUSEHOLD_APP_CONFIG_NO_TEMPLATE.'});
    } else if (entry && supported(ctx,entry,app,cache)) {
      reviewedAbsent.push(subject);
    } else {
      out.findings.push({subject,path:registry,code:'setup',
        message:'This path needs a setup template or an evidence-backed reason to omit it.',
        remedy:'Add __config/templates/household/'+subject+'.example.yml with its intake, or record a reason and a reader or editor naming '+app+' in HOUSEHOLD_APP_CONFIG_NO_TEMPLATE.'});
    }
  }
  out.limits!.push(reviewedAbsent.length+' paths intentionally have no setup template. See HOUSEHOLD_APP_CONFIG_NO_TEMPLATE in '+registry+' for reasons and evidence.');
  for (const subject of new Set([...out.registered,...decisions.keys()])) {
    if (!owners.has(subject) || !['none','read','write'].includes(decisions.get(subject) ?? ''))
      out.findings.push({subject,path:registry,code:'editor',message:'Missing, invalid or obsolete Admin decision.',
        remedy:'Review the exact path separately and record none, read or write. Remove retired decisions.'});
  }
  return [out];
}
