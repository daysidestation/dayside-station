import { isFunction, isNodesEquivalent, traverse, type Node } from '@babel/types';
import type { Context } from '../types.ts';
import { statements } from './pilot-source.ts';

type Read = {
  scope:string; receiver?:Node; target?:Node; method:string; tolerant:boolean; line:number|undefined;
};

function name(node:Node): string {
  if (node.type==='Identifier') return node.name;
  if (node.type==='PrivateName') return '#'+node.id.name;
  return node.type==='StringLiteral' ? node.value : '';
}

// Distinguish a writer method from a display method reading the very same file.
function scopeName(node:Node) {
  if (node.type==='ClassDeclaration' || node.type==='ClassExpression' ||
      node.type==='FunctionDeclaration' || node.type==='FunctionExpression') return node.id?.name;
  if (node.type==='ClassMethod' || node.type==='ClassPrivateMethod' || node.type==='ObjectMethod')
    return name(node.key);
  if (node.type==='VariableDeclarator' && isFunction(node.init)) return name(node.id);
  if ((node.type==='ObjectProperty' || node.type==='ClassProperty' || node.type==='ClassPrivateProperty')
      && isFunction(node.value)) return name(node.key);
}

function reads(ctx:Context, path:string) {
  const body=statements(ctx,path);
  const imports=new Map<string,string>();
  for (const item of body) if (item.type==='ImportDeclaration')
    for (const spec of item.specifiers) if (spec.type==='ImportSpecifier')
      imports.set(spec.local.name,name(spec.imported));
  const sites:Read[]=[];
  for (const statement of body) traverse(statement,(call,ancestors)=>{
    if (call.type!=='CallExpression' && call.type!=='OptionalCallExpression') return;
    const {callee}=call;
    const member=callee.type==='MemberExpression' || callee.type==='OptionalMemberExpression';
    if (member && callee.computed && callee.property.type!=='StringLiteral') return;
    const method=member ? name(callee.property) : imports.get(name(callee)) ?? name(callee);
    const target=call.arguments[0];
    const store=member && /^(readStrict|readStrictEntry|read)$/.test(method);
    if (!store && !(target && /^(loadYamlForUpdate|loadYamlSafe|loadYaml|loadYamlFromPath)$/.test(method))) return;
    sites.push({
      scope:ancestors.map(a=>scopeName(a.node)).filter(Boolean).join('/'),
      // A store scopes the path. YAML file helpers may be imported directly or via a namespace.
      receiver:store ? callee.object : undefined, target, method,
      tolerant:store ? method==='read' : method!=='loadYamlForUpdate', line:call.loc?.start.line,
    });
  });
  return sites;
}

const equivalent=(a?:Node,b?:Node)=>a ? isNodesEquivalent(a,b) : !b;
const sameRead=(a:Read,b:Read)=>a.scope===b.scope && equivalent(a.receiver,b.receiver) && equivalent(a.target,b.target);

// The exact comparison gives a precise location. Declared writers additionally
// retain their strict-read coverage when a helper or its parameter is renamed.
export function readRegression(ctx: Context, path:string): string | undefined {
  if (!ctx.previous?.files.has(path) || !ctx.files.has(path)) return;
  const removed=reads(ctx.previous,path);
  if (!removed.some(site=>!site.tolerant)) return;
  const added:Read[]=[];
  const current=reads(ctx,path);
  const before=removed.filter(site=>!site.tolerant).length;
  const after=current.filter(site=>!site.tolerant).length;
  // Cancel matching calls one at a time. A retained strict read must not hide
  // another one that became tolerant, or implicate a newly added display read.
  for (const site of current) {
    const index=removed.findIndex(old=>old.tolerant===site.tolerant && sameRead(old,site));
    if (index>=0) removed.splice(index,1);
    else if (site.tolerant) added.push(site);
  }
  for (const site of added) {
    const old=removed.find(prior=>!prior.tolerant && sameRead(prior,site));
    if (old) return `Replaced ${old.method} with ${site.method} at line ${site.line}. An unreadable record could be mistaken for missing data.`;
  }
  const declaration=path.replace(/\.[^./]+$/,'.record.yml');
  if (after<before && ctx.previous.files.has(declaration) && ctx.files.has(declaration)) {
    return `Strict update reads in this declared writer fell from ${before} to ${after}. Check the read before each write, including calls moved to helpers.`;
  }
}
