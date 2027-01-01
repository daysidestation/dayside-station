// Accept JSON Lines from the logger or VictoriaLogs (flattened data.* fields).
import { createInterface } from 'node:readline';
const groups = new Map();
for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const row = JSON.parse(line);
  if (![row.event,row._msg,row.message].includes('ui.loading.complete')) continue;
  const field = name => row.data?.[name] ?? row['data.' + name];
  const key = ['componentId','regionId','waitType','outcome'].map(field).join('/');
  const elapsed = Number(field('elapsedMs')), visible = Number(field('visibleMs'));
  if (![elapsed,visible].every(Number.isFinite)) continue;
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
