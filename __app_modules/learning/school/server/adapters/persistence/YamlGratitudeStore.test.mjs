import {it,expect} from 'vitest';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import {YamlGratitudeStore} from './YamlGratitudeStore.mjs';

it('refuses blank, misidentified, malformed, and impossible completed evidence',async()=>{
  const root=mkdtempSync(path.join(tmpdir(),'strict-gratitude-'));
  const store=new YamlGratitudeStore({configService:{getHouseholdPath:p=>path.join(root,p)}});
  const dir=path.join(root,'school/records/gratitude/child');mkdirSync(dir,{recursive:true});
  try{
    for(const source of ['', 'events: [broken',yaml.dump({learnerId:'other',studyDay:'2026-11-16',events:[]}),yaml.dump({learnerId:'child',studyDay:'2026-11-16',events:[{type:'completed',at:'2026-11-16T18:00:00Z'}]}),yaml.dump({learnerId:'child',studyDay:'2026-11-16',events:[null]})]){
      const file=path.join(dir,'2026-11-16.yml');
      const before=new Set(readdirSync(dir));
      writeFileSync(file,source);
      expect((await store.read('child','2026-11-16')).status).toBe('corrupt');
      await expect(store.append('child','2026-11-16',{type:'opened',at:'2026-11-16T18:00:00Z'})).rejects.toThrow(/corrupt/);
      expect(readFileSync(file,'utf8')).toBe(source);
      const copies=readdirSync(dir).filter(name=>name.startsWith('2026-11-16.yml.corrupt-') && !before.has(name));
      expect(copies).toHaveLength(1);
      expect(readFileSync(path.join(dir,copies[0]),'utf8')).toBe(source);
    }
  }finally{rmSync(root,{recursive:true,force:true});}
});
it('does not turn a failed learner-directory read into an empty history',async()=>{
  const root=mkdtempSync(path.join(tmpdir(),'strict-list-'));
  const parent=path.join(root,'school/records/gratitude');mkdirSync(parent,{recursive:true});writeFileSync(path.join(parent,'child'),'not a directory');
  const store=new YamlGratitudeStore({configService:{getHouseholdPath:p=>path.join(root,p)}});
  try{await expect(store.listDays('child')).rejects.toThrow();}finally{rmSync(root,{recursive:true,force:true});}
});

it('retains older refusal events without a cooldown length and extra day fields on retry', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'gratitude-retry-'));
  try {
    const store = new YamlGratitudeStore({configService: {getHouseholdPath: p => path.join(root, p)}});
    const learnerId = 'child', studyDay = '2026-11-16';
    const dir = path.join(root, 'school/records/gratitude', learnerId);
    mkdirSync(dir, {recursive: true});
    const file = path.join(dir, studyDay + '.yml');
    const at = studyDay + 'T18:00:00Z', retryAt = studyDay + 'T18:30:00Z';
    const events = [
      {type: 'submitted', attemptId: 'old', at, via: 'typed', text: '...', extra: {language: 'en'}},
      {type: 'assessed', attemptId: 'old', at, verdict: 'nonsense'},
      {type: 'refused', attemptId: 'old', at, reason: 'nonsense', retryAt},
    ];
    const original = {learnerId, studyDay, origin: {revision: 1}, events};
    const text = yaml.dump(original);
    writeFileSync(file, text);
    expect(await store.read(learnerId, studyDay)).toEqual({status: 'ok', events});
    const retry = {type: 'submitted', attemptId: 'next', at: retryAt, via: 'typed', text: 'My books'};
    await expect(store.append(learnerId, studyDay, {...retry, at})).rejects.toThrow(/event chain/);
    expect(readFileSync(file, 'utf8')).toBe(text);
    await store.append(learnerId, studyDay, retry);
    expect(yaml.load(readFileSync(file, 'utf8'))).toEqual({...original, events: [...events, retry]});
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

it('refuses to replace an unreadable day or create a recovery copy without its bytes', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'gratitude-unreadable-'));
  try {
    const store = new YamlGratitudeStore({configService: {getHouseholdPath: p => path.join(root, p)}});
    const dir = path.join(root, 'school/records/gratitude/child');
    const day = '2026-11-16';
    mkdirSync(path.join(dir, day + '.yml'), {recursive: true});
    expect((await store.read('child', day)).status).toBe('unreadable');
    await expect(store.append('child', day, {type: 'opened', at: day + 'T18:00:00Z'})).rejects.toThrow(/unreadable/);
    expect(readdirSync(dir)).toEqual([day + '.yml']);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});
