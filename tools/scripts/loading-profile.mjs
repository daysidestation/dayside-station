// Accept JSON Lines from the logger or VictoriaLogs (flattened data.* fields).
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
const groups = new Map();
const report = process.argv[2] && JSON.parse(readFileSync(process.argv[2],'utf8'));
const declared = new Set(report?.inventory.regions);
for (const entry of report?.entries ?? []) {
  if (entry.appContainer) declared.add(entry.key + '/launch/code');
  if (entry.role === 'widget' && ['host','mixed'].includes(entry.data) && entry.waitsFor?.length !== 0) {
    declared.add(entry.key + '/sources/host');
    declared.add(entry.key + '/sources/refresh');
  }
}
const observed = new Set(), unknown = new Set(), missing = new Set();
for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const row = JSON.parse(line);
  if (![row.event,row._msg,row.message].includes('ui.loading.complete')) continue;
  const field = name => row.data?.[name] ?? row['data.' + name];
  const key = ['componentId','regionId','waitType','outcome'].map(field).join('/');
  const elapsed = Number(field('elapsedMs')), visible = Number(field('visibleMs'));
  if (![elapsed,visible].every(Number.isFinite)) continue;
  const id = ['componentId','regionId','waitType'].map(field).join('/');
  if (report) {
    if (declared.has(id)) observed.add(id);
    else if (!(field('waitType') === 'refresh' && declared.has(id.replace(/refresh$/, 'api')))) unknown.add(id);
    if (String(field('missing')) === 'true') missing.add(id);
  }
  if (!groups.has(key)) groups.set(key, {elapsed:[],visible:[]});
  const g = groups.get(key);
  g.elapsed.push(elapsed);
  g.visible.push(visible);
}
function summarize(prefix, times) {
  times.sort((a,b) => a-b);
  return Object.fromEntries([50,95].map(p=>[prefix+'P'+p,times[Math.ceil(times.length*p/100)-1]]));
}
console.table([...groups].map(([region,{elapsed,visible}]) => ({
  region, count:elapsed.length, ...summarize('elapsed',elapsed), ...summarize('visible',visible),
})).sort((a,b)=>b.elapsedP95-a.elapsedP95));
if (report) console.log(JSON.stringify({
  declared:declared.size, observed:observed.size, undeclared:[...unknown].sort(), missing:[...missing].sort(),
  unseen:[...declared].filter(id => !observed.has(id)).sort(),
}));
