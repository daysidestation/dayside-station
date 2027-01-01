import { Ajv } from 'ajv';
import { posix } from 'node:path';
import { createRequire } from 'node:module';
import { traverseFast, file, program, type CallExpression, type OptionalCallExpression, type Node, type Statement } from '@babel/types';
import { load } from 'js-yaml';
import type { Context, Outcome } from '../types.ts';
import { packageResolver } from './capabilities.ts';
import { statements } from './pilot-source.ts';
import { readRegression } from './record-reads.ts';

const registry = '__contracts/records.yml';
const text = {type:'string',pattern:'\\S'};
type RecordContract = {id:string; test:string; cases:{compatibility:string; recovery:string}};
const fields = {
  version:{const:1}, id:{type:'string',pattern:'^[a-z][a-z0-9.-]*$'},
  compatibility:text, migration:text, recovery:text, test:{type:'string',pattern:'\\.test\\.[cm]?[jt]sx?$'},
  cases:{type:'object',properties:{compatibility:text,recovery:text},required:['compatibility','recovery'],additionalProperties:false},
};
const valid = new Ajv({strict:true}).compile<RecordContract>({
  type:'object', properties:fields, required:Object.keys(fields), additionalProperties:false,
});

const extensions = ['mjs','js','cjs','ts','mts','cts','jsx','tsx'];
const sourceFile = new RegExp('\\.(?:'+extensions.join('|')+')$');
const omit = /(?:\.(?:test|spec|case|stories|d)\.|\/(?:tests?|testing|__tests__|fixtures|vendor|dist|build|node_modules)\/)/;
const adapter = /\/(?:1_)?adapters\/persistence\/(?:.*\/)?Yaml[^/.]+\.mjs$/;
const yamlHelper = /^(?:write|save|append|atomic|replace)\w*ya?ml(?:ToPath|Text|File)?(?:Atomic|Strict)?(?:Async|Result)?$/i;
const fileWrite = /^(?:write|append)(?:Binary|TextFile|File)(?:Atomic|Strict|Exclusive)?(?:Sync|Async)?$/;

function name(node:Node):string {
  if (node.type==='Identifier') return node.name;
  if (node.type==='PrivateName') return node.id.name;
  if (node.type==='StringLiteral') return node.value;
  if (node.type==='MemberExpression' || node.type==='OptionalMemberExpression')
    return node.computed && node.property.type!=='StringLiteral' ? '' : name(node.property);
  return '';
}

// Resolve named re-exports in the candidate tree. A test importing another
// symbol through the same public entry does not exercise this writer.
function writerBindings(ctx: Context, writer: string, file: string, body: Statement[]) {
  const bindings = new Set<string>();
  const alias = packageResolver(ctx);
  const resolve = (from: string, request: string) => request.startsWith('.') ?
    posix.join(posix.dirname(from), request) : request.startsWith('#') ? alias(from, request) : undefined;
  const seen = new Set<string>();
  function exportsWriter(target: string | undefined, symbol: string): boolean {
    if (!target || !ctx.files.has(target) || !sourceFile.test(target)) return false;
    if (target === writer) return true;
    const key = target + '#' + symbol;
    if (seen.has(key)) return false;
    seen.add(key);
    for (const item of statements(ctx,target)) {
      if ((item.type !== 'ExportNamedDeclaration' && item.type !== 'ExportAllDeclaration') ||
          !item.source || item.exportKind === 'type') continue;
      const next = resolve(target,item.source.value);
      if (item.type === 'ExportAllDeclaration') {
        if (symbol !== 'default' && exportsWriter(next,symbol)) return true;
      } else for (const spec of item.specifiers) {
        if (spec.type === 'ExportSpecifier' && spec.exportKind !== 'type' && name(spec.exported) === symbol &&
            exportsWriter(next,name(spec.local))) return true;
      }
    }
    return false;
  }
  for (const item of body) {
    if (item.type !== 'ImportDeclaration' || item.importKind === 'type') continue;
    const target = resolve(file,item.source.value);
    for (const spec of item.specifiers) {
      if (spec.type === 'ImportSpecifier' && spec.importKind === 'type') continue;
      const symbol = spec.type === 'ImportSpecifier' ? name(spec.imported) :
        spec.type === 'ImportDefaultSpecifier' ? 'default' : '*';
      seen.clear();
      if (exportsWriter(target,symbol)) bindings.add(spec.local.name);
    }
  }
  return bindings;
}

// Verify source linkage without loading the writer or executing test code.
// The actual preservation behavior is checked by running these suites in CI.
function evidenceProblems(ctx: Context, writer: string, record: RecordContract) {
  const {test,cases} = record;
  if (cases.compatibility === cases.recovery) return ['Use distinct compatibility and recovery cases.'];
  const body = statements(ctx,test);
  const imported = writerBindings(ctx,writer,test,body);
  if (!imported.size) return ['No import of '+writer+' in '+test+'.'];
  const titles = new Map(Object.values(cases).map(title=>[title,[] as boolean[]]));
  const vitest = new Map<string,string>();
  for (const item of body) {
    if (item.type !== 'ImportDeclaration' || item.source.value !== 'vitest') continue;
    for (const spec of item.specifiers) if (spec.type === 'ImportSpecifier') vitest.set(spec.local.name,name(spec.imported));
  }
  const api = (node: Node) => node.type === 'Identifier' ? vitest.get(node.name) ?? node.name : '';
  const member = (node: Node) => node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression';
  // Follow the constructors, setup hooks and simple local factories used by
  // the owners. A constructor alone cannot demonstrate an attempted write.
  function inspect(node: Node, bindings: Set<string>) {
    let exercised = false, asserted = false;
    function bound(value: Node | null | undefined): boolean {
      if (!value) return false;
      if (value.type === 'Identifier') return bindings.has(value.name);
      if (value.type === 'NewExpression' || value.type === 'CallExpression') return bound(value.callee);
      if (value.type === 'ArrowFunctionExpression') return bound(value.body);
      if (value.type === 'AwaitExpression') return bound(value.argument);
      return member(value) && bound(value.object);
    }
    if (node.type==='BlockStatement') {
      const end=node.body.findIndex(stmt=>stmt.type==='ReturnStatement' || stmt.type==='ThrowStatement');
      if (end!==-1) node={...node,body:node.body.slice(0,end+1)};
    }
    traverseFast(node, item=>{
      if (item.type === 'VariableDeclarator' && item.id.type === 'Identifier' && bound(item.init)) bindings.add(item.id.name);
      if (item.type === 'AssignmentExpression' && item.left.type === 'Identifier' && bound(item.right)) bindings.add(item.left.name);
      if (item.type !== 'CallExpression' && item.type !== 'OptionalCallExpression') return;
      const {callee} = item;
      if ((callee.type === 'Identifier' && imported.has(callee.name)) || (member(callee) && bound(callee.object) &&
        !['toString','valueOf','hasOwnProperty','constructor'].includes(name(callee))))
        exercised = true;
      if (!member(callee)) return;
      let root = callee.object;
      while (member(root)) root = root.object;
      if (['toBeDefined','toBeInstanceOf'].includes(name(callee))) return;
      const actual = root.type === 'CallExpression' && api(root.callee) === 'expect' ? root.arguments[0] :
        api(root) === 'assert' ? item.arguments[0] : undefined;
      // A constant comparison can pass even after all the recovery logic is
      // deleted. Require the assertion to inspect a value or execute a probe.
      if (actual) traverseFast(actual, value=>{
        if ((value.type==='Identifier' && !['undefined','NaN','Infinity'].includes(value.name)) ||
          value.type==='CallExpression' || value.type==='OptionalCallExpression') asserted = true;
      });
    });
    return exercised && asserted;
  }
  function suite(nodes: Statement[], parent: Set<string>) {
    const bindings = new Set(parent);
    const calls = nodes.flatMap(node=>node.type === 'ExpressionStatement' && node.expression.type === 'CallExpression'
      ? [node.expression] : []);
    for (const node of nodes) if (node.type === 'VariableDeclaration') inspect(node,bindings);
    for (const call of calls) if (['beforeEach','beforeAll'].includes(api(call.callee))) inspect(call,bindings);
    for (const call of calls) {
      const [title, callback] = call.arguments;
      if (callback?.type !== 'FunctionExpression' && callback?.type !== 'ArrowFunctionExpression') continue;
      const fn = api(call.callee);
      if ((fn === 'describe' || fn === 'suite') && callback.body.type === 'BlockStatement') suite(callback.body.body,bindings);
      if ((fn === 'it' || fn === 'test') && title.type === 'StringLiteral')
        titles.get(title.value)?.push(inspect(callback.body,new Set(bindings)));
    }
  }
  suite(body,imported);
  return Object.entries(cases).flatMap(([role,title])=>{
    const found = titles.get(title)!;
    if (found.length !== 1) return [`Expected one active ${role} case named "${title}" in ${test}. Found ${found.length}.`];
    return found[0] ? [] : [`The ${role} case "${title}" in ${test} needs a writer call and an assertion on the result, refusal or stored data.`];
  });
}

// Follow immutable bindings in their lexical scope. An unrelated serializer
// and file write in the same module are only a review signal.
type BindingPath = {node:Node;scope:Scope};
type Scope = {
  getBinding(name:string):{constant:boolean;path:BindingPath;constantViolations:BindingPath[]} | undefined;
};
const publication=/^(?:rename|link|createHardLink)(?:Async|Sync)?$/;
type Visit = (path:{node:CallExpression | OptionalCallExpression; scope:Scope})=>void;
const require = createRequire(import.meta.url);
function fileEvidence(body:Statement[], imports:Map<string,string>, serializers:Set<string>):string|undefined {
  const traverse:(file:Node, visitor:{CallExpression:Visit;OptionalCallExpression:Visit})=>void =
    require('@babel/traverse').default;
  function trace(node:Node|undefined, scope:Scope, target:boolean, depth=0):string|undefined {
    if (!node || depth>10) return;
    const next = (child?:Node) => trace(child,scope,target,depth+1);
    if (node.type==='Identifier') {
      const binding=scope.getBinding(node.name);
      if (binding?.constant && binding.path.node.type==='VariableDeclarator' && binding.path.node.id.type==='Identifier')
        return trace(binding.path.node.init ?? undefined,binding.path.scope,target,depth+1);
      // A single assignment to an otherwise uninitialized local is common
      // when preparing text in a try block. Do not guess across reassignments.
      if (binding?.path.node.type==='VariableDeclarator' && !binding.path.node.init &&
          binding.constantViolations.length===1) {
        const assignment=binding.constantViolations[0];
        const value=assignment.node;
        if (value.type==='AssignmentExpression' && value.operator==='=' && value.left.type==='Identifier' &&
            value.left.name===node.name && (value.end ?? Infinity)<(node.start ?? 0))
          return trace(value.right,assignment.scope,target,depth+1);
      }
    }
    if (node.type==='LogicalExpression') return next(node.left) ?? next(node.right);
    if (node.type==='ConditionalExpression') return next(node.consequent) ?? next(node.alternate);
    if (node.type==='TSAsExpression') return next(node.expression);
    if (node.type==='AwaitExpression') return next(node.argument);
    if (node.type==='CallExpression' || node.type==='OptionalCallExpression') {
      const method=name(node.callee);
      if (target && /^(join|resolve)$/.test(method)) return next(node.arguments.at(-1));
      if (node.callee.type==='Identifier') {
        // Follow local helpers with a single, unambiguous return. Arbitrary
        // calls and functions with multiple exits remain outside this proof.
        const binding=scope.getBinding(method);
        if (binding?.constant) {
          const declaration=binding.path.node;
          const fn=declaration.type==='VariableDeclarator' ? declaration.init : declaration;
          if (fn && (fn.type==='FunctionDeclaration' || fn.type==='ArrowFunctionExpression' || fn.type==='FunctionExpression')) {
            const body=fn.body;
            const returned=body.type!=='BlockStatement' ? body :
              body.body.length===1 && body.body[0].type==='ReturnStatement' ? body.body[0].argument : undefined;
            if (returned) return trace(returned,binding.path.scope,target,depth+1);
          }
        }
      }
      if (target) return;
      if (node.callee.type==='Identifier' && imports.get(method)==='dumpYaml') return 'YAML serialization';
      if (node.callee.type==='MemberExpression' || node.callee.type==='OptionalMemberExpression') {
        const receiver=name(node.callee.object);
        if (serializers.has(receiver) && /^(dump|stringify)$/.test(method)) return 'YAML serialization';
        if (receiver==='JSON' && method==='stringify') return 'JSON serialization';
        if (receiver==='Buffer' && method==='from') return next(node.arguments[0]);
      }
    }
    if (node.type==='BinaryExpression' && node.operator==='+')
      return target ? next(node.right) : next(node.left) ?? next(node.right);
    if (!target) return;
    const suffix=node.type==='StringLiteral' ? node.value :
      node.type==='TemplateLiteral' ? node.quasis.at(-1)?.value.raw : undefined;
    if (suffix && /\.(?:ya?ml|jsonl?)$/i.test(suffix)) return 'a record file path';
  }
  let evidence:string|undefined;
  const inspect:Visit = ({node,scope})=>{
    const method=name(node.callee);
    const actual=node.callee.type==='Identifier' ? imports.get(method) ?? method : method;
    const publish=publication.test(actual);
    if (!publish && actual!=='createWriteStream' && !fileWrite.test(actual)) return;
    const proof=trace(node.arguments[publish?1:0],scope,true) ?? (fileWrite.test(actual) && trace(node.arguments[1],scope,false));
    if (proof) evidence ??= method+'() at line '+node.loc?.start.line+' with '+proof;
  };
  traverse(file(program(body)), {CallExpression:inspect,OptionalCallExpression:inspect});
  return evidence;
}

// Inspect call sites, including aliased imports. A helper can serve several
// callers, and one source may write more than one record. Report it once.
export function yamlWrite(ctx:Context,path:string,directOnly=false):string|undefined {
  if (!/^(?:__app_modules|__capabilities|__backend\/src)\//.test(path) || !sourceFile.test(path) || omit.test(path)) return;
  const source=ctx.read(path);
  if (!/write|save|append|atomic|rename|link|replaceYa?ml/i.test(source) || !/ya?ml|json|writeAtomic|\bwrite\b/i.test(source)) return;
  const body=statements(ctx,path,source);
  const imports=new Map<string,string>();
  const serializers=new Set(['yaml','YAML']);
  for (const node of body) {
    if (node.type!=='ImportDeclaration') continue;
    const yaml=node.source.value==='js-yaml' || node.source.value==='yaml';
    for (const spec of node.specifiers) {
      if (spec.type==='ImportSpecifier') {
        const imported=name(spec.imported);
        imports.set(spec.local.name,yaml && /^(dump|stringify)$/.test(imported) ? 'dumpYaml' : imported);
      } else if (yaml) serializers.add(spec.local.name);
    }
  }
  const strictReads=new Set<string>();
  const atomicWrites=new Map<string,string>();
  const defaults=new Map<string,string>();
  const calls=new Map<string,string>();
  const methodOf=(node:Node)=>node.type==='Identifier' ? imports.get(node.name) ?? node.name : name(node);
  let serializer:string|undefined, file:string|undefined, direct:string|undefined;
  for (const node of body) {
    traverseFast(node, call=>{
      // An injected implementation often defaults to a YAML helper. Require
      // both the binding and a call to its local name in this module.
      if (call.type==='ObjectProperty' || call.type==='AssignmentPattern' || call.type==='VariableDeclarator') {
        const key=call.type==='ObjectProperty' ? call.key : call.type==='AssignmentPattern' ? call.left : call.id;
        const value=call.type==='ObjectProperty' ? call.value : call.type==='AssignmentPattern' ? call.right : call.init;
        const fallback=value?.type==='LogicalExpression' ? value.right : value;
        if (fallback && fallback.type!=='StringLiteral' && name(key) && yamlHelper.test(methodOf(fallback)))
          defaults.set(name(key),methodOf(fallback));
      }
      if (call.type!=='CallExpression' && call.type!=='OptionalCallExpression') return;
      const {callee}=call;
      const receiver=callee.type==='MemberExpression' || callee.type==='OptionalMemberExpression' ? name(callee.object) : '';
      const method=methodOf(callee);
      const site=method+'() at line '+call.loc?.start.line;
      calls.set(method,site);
      if (yamlHelper.test(method)) direct ??= site;
      // DataService scopes write YAML even when the relative path has no suffix.
      // On a renamed scope, pair the atomic write with its strict read API.
      if (receiver && /^(?:readStrict|readStrictEntry)$/.test(method)) strictReads.add(receiver);
      if (receiver && /^(?:write|writeAtomic|writeAtomicResult)$/.test(method)) {
        if (/^(user|household|system|content)$/.test(receiver)) direct ??= receiver+'.'+site;
        else if (method!=='write') atomicWrites.set(receiver,site);
      }
      if (method==='dumpYaml' || method==='amendYamlText' || (serializers.has(receiver) && /^(dump|stringify)$/.test(method)))
        serializer ??= site;
      if (fileWrite.test(method) || method==='createWriteStream' || publication.test(method)) {
        file ??= site;
      }
    });
    if (direct) return direct;
  }
  if (file) {
    const proof=fileEvidence(body,imports,serializers);
    if (proof) return proof;
  }
  if (directOnly) return;
  for (const [alias,helper] of defaults) if (calls.has(alias)) return calls.get(alias)+' with '+helper+' as a default';
  for (const [receiver,site] of atomicWrites) if (strictReads.has(receiver)) return site+' with a strict read';
  // Serialization can live in a different method from the actual disk write.
  if (file && serializer) return file+' and YAML serialization via '+serializer+' in this module';
}

export function check(ctx:Context): Outcome[] {
  const table=load(ctx.read(registry)) as {version?:unknown;records?:unknown};
  if (table?.version!==1 || !Array.isArray(table.records)) throw new Error('Expected version 1 and records in '+registry);
  const out:Outcome={kind:'record',registered:table.records,discovered:[],findings:[],
    limits:['Counts compare declarations with the record index. Adapter filenames suggest further review. No stored files are read or migrated.']};
  const ids=new Set<string>();
  let candidates=0, declared=0;
  for (const path of ctx.files) {
    if (!/^(?:__app_modules|__capabilities|__backend)\//.test(path)) continue;
    if (/\.records?\.ya?ml$/i.test(path) && !path.endsWith('.record.yml')) {
      out.findings.push({subject:path,path,code:'record-name',message:'Unexpected record declaration filename.',
        remedy:'Use <writer>.record.yml beside the writer and register its exact path.'});
      continue;
    }
    if (path.endsWith('.record.yml')) {
      out.discovered.push(path);
      const siblings=extensions.map(ext=>path.replace(/\.record\.yml$/,'.'+ext)).filter(file=>ctx.files.has(file));
      const writer=siblings[0] ?? path.replace(/\.record\.yml$/,'.mjs');
      const issue=(code:string,message:string,remedy:string) => out.findings.push({path,subject:writer,code,message,remedy});
      let record:unknown;
      try { record=load(ctx.read(path)); }
      catch {
        issue('record-yaml','Could not read this record declaration.','Repair the YAML and check for duplicate keys.');
        continue;
      }
      if (siblings.length!==1) issue('writer',siblings.length ? 'Ambiguous writer.' : 'No matching writer.',
        'Keep the declaration beside exactly one owning JavaScript or TypeScript writer with the same stem.');
      if (!valid(record)) {
        issue('format','Invalid record declaration. '+valid.errors?.[0].message,
          'Specify version 1, id, compatibility, migration, recovery, test and literal cases.compatibility and cases.recovery titles.');
        continue;
      }
      if (ids.has(record.id)) issue('duplicate-id','Duplicate record ID '+record.id,'Give each family a single owner.');
      ids.add(record.id);
      if (!ctx.files.has(record.test)) issue('preservation-test','Missing '+record.test,'Add a test for unreadable data and legacy fields.');
      else if (siblings.length===1) {
        for (const message of evidenceProblems(ctx,writer,record)) issue('preservation-case', message,
          'Import this writer, exercise it in two named cases with assertions and run npm run test:file -- '+record.test+'.');
      }
    } else if (sourceFile.test(path)) {
      const named=adapter.test(path);
      const sibling=path.replace(sourceFile,'.record.yml');
      const changed = ctx.changed?.has(path) || ctx.changed?.has(sibling);
      const evidence=ctx.full || changed ? yamlWrite(ctx,path) : undefined;
      if (evidence) candidates++;
      const stripped = ctx.previous?.files.has(sibling) && !ctx.files.has(sibling);
      if (!named && !evidence && !stripped && !ctx.files.has(sibling)) continue;
      if (ctx.files.has(sibling)) {
        if (changed && ctx.previous?.files.has(sibling)) {
          const regression=readRegression(ctx,path);
          if (regression) out.findings.push({subject:path,path,code:'unsafe-read',message:regression,
            remedy:'Use a strict update read. Treat only confirmed absence as a new record and exercise recovery with unreadable input.'});
        }
        if (evidence) declared++;
        continue;
      }
      // Check the destination, not a list supplied by the change. A filename
      // or a likely serializer next to an unrelated write remains advisory.
      const added = changed && ctx.previous && evidence && yamlWrite(ctx,path,true) &&
        !(ctx.previous.files.has(path) && yamlWrite(ctx.previous,path,true));
      if (stripped || added) {
        out.findings.push({subject:path, path, code:'writer-contract',
          message: stripped ? 'A writer lost its preservation contract.' : 'New direct record writer: '+evidence+'.',
          remedy:'Use an existing writer or declare compatibility, migration, recovery and tested cases in '+sibling+' and register it in '+registry+'.'});
        continue;
      }
      out.findings.push({subject:path,path,advisory:true,code:named?'adapter-review':'writer-review',
        message:evidence ? 'Potential record writer without a declaration. Found '+evidence+'.' :
          'Potential YAML adapter without a record declaration.',
        remedy:'Trace the saved data to its owner. For durable records add '+sibling+' and a preservation test, then index the declaration in '+registry+'.'});
    }
  }
  out.limits!.push(ctx.full
    ? `${candidates} potential YAML or JSON writer modules in applications, capabilities and backend src, ${declared} with sibling declarations. Static calls and serializer/file-write pairs cannot establish ownership or trace all wrappers.`
    : 'Use --full for JavaScript and TypeScript write calls beyond conventionally named persistence adapters.');
  return [out];
}
