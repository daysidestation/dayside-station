import { Ajv } from 'ajv';
import { load } from 'js-yaml';
import type { Context, Outcome } from '../types.ts';

const registry = '__contracts/records.yml';
const text = {type:'string',pattern:'\\S'};
const fields = {
  version:{const:1}, id:{type:'string',pattern:'^[a-z][a-z0-9.-]*$'},
  compatibility:text, migration:text, recovery:text, test:{type:'string',pattern:'\\.test\\.[cm]?[jt]sx?$'},
};
const valid = new Ajv({strict:true}).compile<{id:string; test:string}>({
  type:'object', properties:fields, required:Object.keys(fields), additionalProperties:false,
});

export function check(ctx:Context): Outcome[] {
  const table=load(ctx.read(registry)) as {version?:unknown;records?:unknown};
  if (table?.version!==1 || !Array.isArray(table.records)) throw new Error('Expected version 1 and records in '+registry);
  const out:Outcome={kind:'record',registered:table.records,discovered:[],findings:[],
    limits:['Counts cover owner declarations. Adapter filenames suggest further review. No stored files are read or migrated.']};
  const ids=new Set<string>();
  for (const path of ctx.files) {
    if (!/^(?:__app_modules|__capabilities|__backend)\//.test(path)) continue;
    if (path.endsWith('.record.yml')) {
      out.discovered.push(path);
      const writer=path.replace(/\.record\.yml$/,'.mjs');
      const issue=(code:string,message:string,remedy:string) => out.findings.push({path,subject:writer,code,message,remedy});
      let record:unknown;
      try { record=load(ctx.read(path)); }
      catch {
        issue('record-yaml','Could not read this record declaration.','Repair the YAML and check for duplicate keys.');
        continue;
      }
      if (!ctx.files.has(writer)) issue('writer','No matching writer.','Keep the declaration beside its owning .mjs writer.');
      if (!valid(record)) {
        issue('format','Invalid record declaration. '+valid.errors?.[0].message,
          'Specify version 1, id, compatibility, migration, recovery and a test path.');
        continue;
      }
      if (ids.has(record.id)) issue('duplicate-id','Duplicate record ID '+record.id,'Give each family a single owner.');
      ids.add(record.id);
      if (!ctx.files.has(record.test)) issue('preservation-test','Missing '+record.test,'Add a test for unreadable data and legacy fields.');
    } else if (/\/(?:1_)?adapters\/persistence\/(?:.*\/)?Yaml[^/.]+\.mjs$/.test(path) &&
        !ctx.files.has(path.replace(/\.mjs$/,'.record.yml'))) {
      out.findings.push({subject:path,path,advisory:true,code:'adapter-review',
        message:'Potential YAML adapter without a record declaration.',
        remedy:'If it owns durable writes, document preservation and recovery beside the writer and index the .record.yml file.'});
    }
  }
  return [out];
}
