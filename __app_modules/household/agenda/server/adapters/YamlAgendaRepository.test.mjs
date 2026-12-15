import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { YamlAgendaRepository } from './YamlAgendaRepository.mjs';
import { writtenPlanId, writtenListFile } from '../testing/writtenListIds.mjs';

const series = {schema:'agenda-series/v1',series_id:'family',household_id:'home',revision:0,title:'Together',calendar:{frequency:'weekly',timezone:'America/Los_Angeles',week_starts_on:'monday',default_day:'monday'},status:'active',defaults:{participants:[],list:{title:'Together',sections:[{uid:'s',items:[{uid:'i',title:'Song',play:{contentId:'files:song'}}]}]},activity_settings:{}}};
let dir, repo;
beforeEach(async () => { dir=mkdtempSync(path.join(tmpdir(),'agenda-')); repo=new YamlAgendaRepository({pathForHousehold:()=>dir}); await repo.mutateSeries({householdId:'home',seriesId:'family',expectedEtag:null,mutate:()=>series}); });
afterEach(()=>rmSync(dir,{recursive:true,force:true}));
it('surfaces an invalid series document during enumeration',async()=>{const fs=await import('node:fs');const invalid=path.join(dir,'agendas','series','broken');fs.mkdirSync(invalid,{recursive:true});fs.writeFileSync(path.join(invalid,'series.yml'),'household_id: foreign\n');await expect(repo.listSeries({householdId:'home'})).rejects.toMatchObject({code:'invalid_document'});});

it('rejects unsupported embedded list values before changing a persisted template', async () => {
 const {EmbeddedListCodec:ListConfigCodec}=await import('../../../../../__capabilities/content-catalog/server/list-codec.mjs');
 const strict=new YamlAgendaRepository({pathForHousehold:()=>dir,listCodec:ListConfigCodec});
 const current=await strict.readSeries({householdId:'home',seriesId:'family'});
 const bad=structuredClone(current.document);
 bad.defaults.list.sections[0].items[0]={uid:'i',title:'Game',open:{app:'party-games/test'}};
 await expect(strict.mutateSeries({householdId:'home',seriesId:'family',expectedEtag:current.etag,mutate:()=>bad})).rejects.toMatchObject({code:'invalid_document'});
 expect((await strict.readSeries({householdId:'home',seriesId:'family'})).etag).toBe(current.etag);
});

it('rejects action options the persistence codec would drop', async () => {
 const {EmbeddedListCodec}=await import('../../../../../__capabilities/content-catalog/server/list-codec.mjs');
 const strict=new YamlAgendaRepository({pathForHousehold:()=>dir,listCodec:EmbeddedListCodec});
 const current=await strict.readSeries({householdId:'home',seriesId:'family'});
 const bad=structuredClone(current.document);bad.defaults.list.sections[0].items[0].play={contentId:'files:song',extra:'lost'};
 await expect(strict.mutateSeries({householdId:'home',seriesId:'family',expectedEtag:current.etag,mutate:()=>bad})).rejects.toMatchObject({code:'invalid_document'});
});

it('persists template lists through the real codec and reads back canonical actions', async () => {
 const {EmbeddedListCodec}=await import('../../../../../__capabilities/content-catalog/server/list-codec.mjs');
 const strict=new YamlAgendaRepository({pathForHousehold:()=>dir,listCodec:EmbeddedListCodec});
 const current=await strict.readSeries({householdId:'home',seriesId:'family'});
 const next=structuredClone(current.document);next.defaults.list.sections[0].items[0]={uid:'i',title:'Song',label:'Opening song',image:'/art.jpg',active:false,play:{contentId:'files:song'},resume:true};
 const saved=await strict.mutateSeries({householdId:'home',seriesId:'family',expectedEtag:current.etag,mutate:()=>next});
 const {readFileSync}=await import('node:fs');const yaml=(await import('js-yaml')).default;
 const disk=yaml.load(readFileSync(path.join(dir,'agendas','series','family','series.yml'),'utf8'));
 expect(disk.defaults.list.sections[0].items[0]).toMatchObject({uid:'i',input:'files:song'});
 expect(saved.document.defaults.list.sections[0].items[0]).toMatchObject({uid:'i',title:'Song',label:'Opening song',image:'/art.jpg',active:false,play:{contentId:'files:song'},resume:true});
});

it('surfaces unknown embedded fields from disk instead of normalizing them away', async () => {
 const {EmbeddedListCodec}=await import('../../../../../__capabilities/content-catalog/server/list-codec.mjs');
 const file=path.join(dir,'agendas','series','family','series.yml');
 const current=(await repo.readSeries({householdId:'home',seriesId:'family'})).document;
 current.defaults.list.surprise='lost';writeFileSync(file,JSON.stringify(current));
 const strict=new YamlAgendaRepository({pathForHousehold:()=>dir,listCodec:EmbeddedListCodec});
 await expect(strict.readSeries({householdId:'home',seriesId:'family'})).rejects.toMatchObject({code:'invalid_document'});
});

it('rejects malformed string content actions that the codec would discard', async () => {
 const {EmbeddedListCodec}=await import('../../../../../__capabilities/content-catalog/server/list-codec.mjs');
 const strict=new YamlAgendaRepository({pathForHousehold:()=>dir,listCodec:EmbeddedListCodec});
 const current=await strict.readSeries({householdId:'home',seriesId:'family'});
 const bad=structuredClone(current.document);bad.defaults.list.sections[0].items[0].play='song';
 await expect(strict.mutateSeries({householdId:'home',seriesId:'family',expectedEtag:current.etag,mutate:()=>bad})).rejects.toMatchObject({code:'invalid_document'});
});

it('preserves an intentionally empty template through codec persistence', async () => {
 const {EmbeddedListCodec}=await import('../../../../../__capabilities/content-catalog/server/list-codec.mjs');
 const strict=new YamlAgendaRepository({pathForHousehold:()=>dir,listCodec:EmbeddedListCodec});
 const current=await strict.readSeries({householdId:'home',seriesId:'family'});
 const next=structuredClone(current.document);next.defaults.list.sections=[];
 const saved=await strict.mutateSeries({householdId:'home',seriesId:'family',expectedEtag:current.etag,mutate:()=>next});
 expect(saved.document.defaults.list.sections).toEqual([]);
});

it('preserves an authored label even when it equals the title',async()=>{
 const {EmbeddedListCodec}=await import('../../../../../__capabilities/content-catalog/server/list-codec.mjs');
 const strict=new YamlAgendaRepository({pathForHousehold:()=>dir,listCodec:EmbeddedListCodec});const current=await strict.readSeries({householdId:'home',seriesId:'family'});
 const next=structuredClone(current.document);next.defaults.list.sections[0].items[0]={uid:'i',title:'Song',label:'Song',play:{contentId:'files:song'}};
 const saved=await strict.mutateSeries({householdId:'home',seriesId:'family',expectedEtag:current.etag,mutate:()=>next});
 expect(saved.document.defaults.list.sections[0].items[0]).toHaveProperty('label','Song');
});

it('rejects an unsupported legacy action before it can normalize to Play',async()=>{
 const {EmbeddedListCodec}=await import('../../../../../__capabilities/content-catalog/server/list-codec.mjs');
 const strict=new YamlAgendaRepository({pathForHousehold:()=>dir,listCodec:EmbeddedListCodec});const current=await strict.readSeries({householdId:'home',seriesId:'family'});
 const bad=structuredClone(current.document);bad.defaults.list.sections[0].items[0]={uid:'i',label:'Song',input:'files:song',action:'Teleport'};
 await expect(strict.mutateSeries({householdId:'home',seriesId:'family',expectedEtag:current.etag,mutate:()=>bad})).rejects.toMatchObject({code:'invalid_document'});
});

it('retains supported legacy playback fields across the embedded codec',async()=>{
 const {EmbeddedListCodec}=await import('../../../../../__capabilities/content-catalog/server/list-codec.mjs');
 const strict=new YamlAgendaRepository({pathForHousehold:()=>dir,listCodec:EmbeddedListCodec});const current=await strict.readSeries({householdId:'home',seriesId:'family'});
 const next=structuredClone(current.document);next.defaults.list.sections[0].items[0]={uid:'i',label:'Song',input:'files:song',action:'Play',priority:3,hold:true,resume:false,seconds:0,image:'/image.jpg',active:false};
 const saved=await strict.mutateSeries({householdId:'home',seriesId:'family',expectedEtag:current.etag,mutate:()=>next});
 expect(saved.document.defaults.list.sections[0].items[0]).toMatchObject({uid:'i',label:'Song',priority:3,hold:true,resume:false,seconds:0,image:'/image.jpg',active:false,play:{contentId:'files:song'}});
});

it('rejects malformed empty legacy input instead of dropping it',async()=>{
 const {EmbeddedListCodec}=await import('../../../../../__capabilities/content-catalog/server/list-codec.mjs');const strict=new YamlAgendaRepository({pathForHousehold:()=>dir,listCodec:EmbeddedListCodec});const current=await strict.readSeries({householdId:'home',seriesId:'family'});
 const bad=structuredClone(current.document);bad.defaults.list.sections[0].items[0]={uid:'i',label:'Song',input:'',action:'Play'};
 await expect(strict.mutateSeries({householdId:'home',seriesId:'family',expectedEtag:current.etag,mutate:()=>bad})).rejects.toMatchObject({code:'invalid_document'});
});

it('retains a supported Android legacy launch while rejecting malformed targets',async()=>{
 const {EmbeddedListCodec}=await import('../../../../../__capabilities/content-catalog/server/list-codec.mjs');const strict=new YamlAgendaRepository({pathForHousehold:()=>dir,listCodec:EmbeddedListCodec});const current=await strict.readSeries({householdId:'home',seriesId:'family'});
 const next=structuredClone(current.document);next.defaults.list.sections[0].items[0]={uid:'i',label:'App',input:'android:org.example/Main',action:'Android'};
 const saved=await strict.mutateSeries({householdId:'home',seriesId:'family',expectedEtag:current.etag,mutate:()=>next});expect(saved.document.defaults.list.sections[0].items[0].android).toEqual({package:'org.example',activity:'Main'});
 const again=await strict.mutateSeries({householdId:'home',seriesId:'family',expectedEtag:saved.etag,mutate:doc=>doc});expect(again.document.defaults.list.sections[0].items[0].android).toEqual({package:'org.example',activity:'Main'});
});

it('retains equivalent watchlist and legacy encodings across repeated saves',async()=>{
 const {EmbeddedListCodec}=await import('../../../../../__capabilities/content-catalog/server/list-codec.mjs');
 const strict=new YamlAgendaRepository({pathForHousehold:()=>dir,listCodec:EmbeddedListCodec});const initial=await strict.readSeries({householdId:'home',seriesId:'family'});
 const next=structuredClone(initial.document);next.defaults.list.sections[0].items=[{uid:'watch',title:'Watch',src:'files',media_key:'one'},{uid:'legacy',label:'Song',input:'files:song',action:'Play'}];
 const first=await strict.mutateSeries({householdId:'home',seriesId:'family',expectedEtag:initial.etag,mutate:()=>next});
 const second=await strict.mutateSeries({householdId:'home',seriesId:'family',expectedEtag:first.etag,mutate:doc=>doc});
 expect(second.document.defaults.list.sections[0].items).toMatchObject([{uid:'watch',src:'files',media_key:'one',play:{contentId:'files:one'}},{uid:'legacy',label:'Song',play:{contentId:'files:song'}}]);
});

describe('a series planned as one program', () => {
  const seriesV2 = {
    schema: 'agenda-series/v2',
    household_id: 'home',
    series_id: 'family',
    revision: 2,
    title: 'Together',
    status: 'active',
    calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: 'friday', rollover: '03:00' },
  };
  const writtenList = (date) => ({
    schema: 'agenda-plan/v2',
    household_id: 'home',
    series_id: 'family',
    plan_id: writtenPlanId(date),
    meeting_on: date,
    revision: 1,
    status: 'open',
    written_from: { program_revision: 1, digest: 'sha256:x' },
    title: 'Together',
    participants: [],
    list: { sections: [{ uid: 's', items: [{ uid: 'row-a', title: 'Song', input: 'src:song/1' }] }] },
    activity_settings: {},
  });
  const seriesDir = () => path.join(dir, 'agendas', 'series', 'family');

  it('reads the series, its written lists and its older weekly plans side by side', async () => {
    // A weekly plan written before weekly plans were retired.
    const weekly = { document: {
      schema: 'agenda-plan/v1', plan_id: 'ap_weekly', series_id: 'family', household_id: 'home', revision: 0,
      week_of: '2026-11-16', scheduled_on: '2026-11-16', calendar: { timezone: 'America/Los_Angeles', week_starts_on: 'monday' },
      state: 'published', seeded_from: { kind: 'series', id: 'family', revision: 0 }, title: 'Together',
      participants: [], list: { sections: [{ uid: 's', items: [{ uid: 'i', title: 'Song', play: { contentId: 'song' } }] }] },
      activity_settings: {},
    } };
    mkdirSync(path.join(seriesDir(), 'plans'), { recursive: true });
    writeFileSync(path.join(seriesDir(), 'plans', 'ap_weekly.yml'), JSON.stringify(weekly.document));
    writeFileSync(path.join(seriesDir(), 'series.yml'), JSON.stringify(seriesV2));
    for (const date of ['2026-11-20', '2026-11-27']) {
      writeFileSync(path.join(seriesDir(), 'plans', writtenListFile(date)), JSON.stringify(writtenList(date)));
    }
    expect((await repo.readSeries({ householdId: 'home', seriesId: 'family' })).document.schema).toBe('agenda-series/v2');
    const plans = await repo.listPlans({ householdId: 'home', seriesId: 'family' });
    expect(plans.map((plan) => plan.document.plan_id).sort()).toEqual(
      [writtenPlanId('2026-11-20'), writtenPlanId('2026-11-27'), weekly.document.plan_id].sort(),
    );
    const read = await repo.readPlanInSeries({ householdId: 'home', seriesId: 'family', planId: writtenPlanId('2026-11-20') });
    expect(read.document.meeting_on).toBe('2026-11-20');
    expect((await repo.readPlan({ householdId: 'home', planId: 'ap_weekly' })).document.state).toBe('published');
    await expect(repo.readPlanInSeries({ householdId: 'home', seriesId: 'family', planId: '../x' })).rejects.toMatchObject({ code: 'invalid_id' });
  });
});
