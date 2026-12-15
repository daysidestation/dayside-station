import path from 'node:path';
import { createHash } from 'node:crypto';
import yaml from 'js-yaml';
import { dirExists, ensureDir, readDirectory, readTextFromPath, renameFile, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { validateAnyPlan, validateAnySeries, validatePlan, validateSeries } from '../domain/contracts.mjs';
import { AgendaWriteLanes } from './AgendaWriteLanes.mjs';
import { OccurrenceId } from '../domain/ids.mjs';

const fail = (code, message) => Object.assign(new Error(message), {code});
const safe = value => { if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value) || value === '..') throw fail('invalid_id','Invalid path identity'); return value; };
const digest = value => createHash('sha256').update(value).digest('hex');
const clone = value => structuredClone(value);
/** Series folders only: `_purged`, `_backups` and other `_`- or `.`-prefixed folders are not series. */
const seriesEntries = entries => entries.filter(entry => entry.isDirectory() && /^[A-Za-z0-9]/.test(entry.name));
const list = directory => { try { return readDirectory(directory, {withFileTypes:true}); } catch (error) { if (error.code === 'ENOENT') return []; throw error; } };
/** A document and its etag; null when missing; a file that is not YAML is an invalid document. */
function read(file) {
  let raw;
  try {
    raw = readTextFromPath(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  let document;
  try {
    document = yaml.load(raw);
  } catch {
    throw fail('invalid_document', 'Unreadable document');
  }
  return {document, etag: `"${digest(raw)}"`};
}

const sharedLanes = new AgendaWriteLanes();

/** Whether `next` differs from `old` only in its calendar's meeting day and `since` (and its stamps). */
function onlyMeetingDayChanged(old, next) {
  const strip = ({revision, updated_at, calendar, ...rest}) => {
    const {meeting_day, since, ...kept} = calendar || {};
    return {...rest, calendar: kept};
  };
  return JSON.stringify(strip(old)) === JSON.stringify(strip(next));
}

// A program series (v2) is read beside weekly plans (v1); a v2 series carries no list of its own.
function isV1Series(document) {
  return document?.schema !== 'agenda-series/v2';
}

/** Weekly plans are unique per week; written lists per meeting date. */
function planDateKey(document) {
  if (document.meeting_on) {
    // A further meeting that day (a bonus, Phase 9) has a list of its own: `occ-<date>-<n>`.
    return `meeting:${document.meeting_on}:${OccurrenceId.tryParse(document.plan_id, {seriesId: document.series_id})?.sequence ?? 0}`;
  }
  return `week:${document.week_of}`;
}

/** One installed process owns writes. Atomic rename is not cross-process CAS. */
export class YamlAgendaRepository {
  constructor({pathForHousehold,lanes = sharedLanes,listCodec = null,assertWritable = () => {}}) { this.assertWritable=assertWritable; this.listCodec=listCodec; if (typeof pathForHousehold !== 'function') throw new Error('pathForHousehold required'); this.pathForHousehold=pathForHousehold; this.lanes=lanes; }
  validateEmbeddedList(list) {
    if (!this.listCodec) return;
    this.listCodec.validateEmbeddedList(list);
    this.listCodec.serializeListConfig(this.listCodec.normalizeListConfig(list));
  }
  encodeDocument(document, isSeries) {
    if (!this.listCodec) return document;
    const copy=clone(document);
    const owner=isSeries ? copy.defaults : copy;
    owner.list=this.listCodec.serializeEmbeddedList(owner.list);
    return copy;
  }
  decodeDocument(document, isSeries) {
    if (!this.listCodec) return document;
    const owner=isSeries ? document.defaults : document;
    this.listCodec.validateEmbeddedList(owner.list);
    owner.list=this.listCodec.normalizeEmbeddedList(owner.list);
    this.listCodec.validateEmbeddedList(owner.list);
    return document;
  }
  root(householdId) { return path.join(this.pathForHousehold(safe(householdId)),'agendas','series'); }
  seriesDir(householdId,seriesId) { return path.join(this.root(householdId),safe(seriesId)); }
  laneKey(householdId,seriesId) { return JSON.stringify([safe(householdId),safe(seriesId)]); }
  withSeriesLane(key,fn) { return this.lanes.withSeriesLane(key,fn); }
  async readSeries({householdId,seriesId}) {
    const result = read(path.join(this.seriesDir(householdId,seriesId),'series.yml'));
    if (!result) return null;
    const d = result.document;
    if (isV1Series(d)) this.decodeDocument(d,true);
    const ours = d.household_id === householdId && d.series_id === seriesId;
    if (!validateAnySeries(d).valid || !ours) throw fail('invalid_document','Invalid or foreign series');
    return clone(result);
  }
  async listSeries({householdId}) {
    const result=[];
    for (const entry of seriesEntries(list(this.root(householdId)))) {
      const series=await this.readSeries({householdId,seriesId:safe(entry.name)});
      if (series) result.push(series);
    }
    return result;
  }
  async listPlans({householdId,seriesId}) {
    const dir = path.join(this.seriesDir(householdId,seriesId),'plans');
    const result = [];
    for (const entry of list(dir)) {
      if (!entry.isFile() || !entry.name.endsWith('.yml') || entry.name.startsWith('.')) continue;
      const planId = safe(entry.name.slice(0,-4));
      const p = await this.readPlanInSeries({householdId,seriesId,planId});
      if (p) result.push(p);
    }
    const weeks = new Set();
    for (const {document} of result) {
      const key = planDateKey(document);
      if (weeks.has(key)) throw fail('duplicate_week','Duplicate plan week');
      weeks.add(key);
    }
    return result;
  }
  async readPlanInSeries({householdId,seriesId,planId}) {
    const result = read(path.join(this.seriesDir(householdId,seriesId),'plans',`${safe(planId)}.yml`));
    if (!result) return null;
    const d = result.document;
    this.decodeDocument(d,false);
    const ours = d.household_id === householdId && d.series_id === seriesId && d.plan_id === planId;
    if (!validateAnyPlan(d).valid || !ours) throw fail('invalid_document','Invalid or foreign plan');
    return clone(result);
  }
  /**
   * A plan by its household-wide id. A series-qualified written-list id
   * (`<series>.occ-<date>`) is read from its own series. A bare written-list
   * id is unique only in its series: when several series hold it, none is
   * returned rather than an error.
   */
  async readPlan({householdId,planId}) {
    safe(planId);
    // Series-qualified (`<series>.occ-<date>`); a bare `occ-<date>` names no series and is searched for.
    const qualified = OccurrenceId.tryParse(planId);
    if (qualified) {
      return this.readPlanInSeries({householdId, seriesId: safe(qualified.seriesId), planId: qualified.legacyPlanId()});
    }
    let found = null;
    for (const entry of seriesEntries(list(this.root(householdId)))) {
      const seriesId = safe(entry.name);
      const p = await this.readPlanInSeries({householdId, seriesId, planId});
      if (p && found) {
        if (OccurrenceId.tryParse(planId, {seriesId})) return null;
        throw fail('invalid_document','Duplicate plan identity');
      }
      if (p) found = p;
    }
    return found;
  }
  /**
   * `movesDates`: the caller moves every dated document to the new calendar
   * inside `mutate` (a program series changing its meeting day), so a calendar
   * change is not refused for the lists the series already has.
   */
  async mutateSeries({householdId,seriesId,expectedEtag,mutate,movesDates=false}) {
    return this.withSeriesLane(this.laneKey(householdId,seriesId),async()=>{
      this.assertWritable({householdId,seriesId});
      const old=await this.readSeries({householdId,seriesId});
      if ((old?.etag ?? null)!==expectedEtag) throw fail('revision_conflict','Series changed');
      const next=await mutate(clone(old?.document ?? null));
      if (!next || next.household_id!==householdId || next.series_id!==seriesId) throw fail('invalid_document','Invalid series identity');
      next.revision=(old?.document.revision ?? -1)+1;
      const v1=isV1Series(next);
      if (old && isV1Series(old.document)!==v1) throw fail('invalid_document','Series schema is immutable');
      if (!old && !v1) throw fail('invalid_document','Program series are created by migration');
      if (v1) this.validateEmbeddedList(next.defaults?.list);
      if (!(v1 ? validateSeries(next) : validateAnySeries(next)).valid) throw fail('invalid_document','Invalid series');
      if (movesDates && old && !onlyMeetingDayChanged(old.document,next)) throw fail('invalid_document','Only the meeting day may change here');
      const calendarChanged=old && JSON.stringify(old.document.calendar)!==JSON.stringify(next.calendar);
      if (calendarChanged && !(movesDates && !v1) && (await this.listPlans({householdId,seriesId})).length) throw fail('calendar_locked','Calendar migration required');
      const file=path.join(this.seriesDir(householdId,seriesId),'series.yml');
      saveYamlToPathAtomic(file,v1 ? this.encodeDocument(next,true) : next,{durable:true});
      return this.readSeries({householdId,seriesId});
    });
  }
  /** Rename a folder, then fsync both parent directories. */
  moveFolder(source,target) { renameFile(source,target,{durable:true}); }
  purgedRoot(householdId) { return path.join(this.pathForHousehold(safe(householdId)),'agendas','_purged'); }
  /**
   * Move a whole series folder to `agendas/_purged/<seriesId>-<stamp>/` under its
   * lane, after `check` accepts the current series document. A move, never a delete.
   * `afterMove` runs inside the lane once the folder has moved. When the move
   * happened but its directory fsync failed, the result says `durable: false`
   * rather than reporting a purge that did take place as a failure.
   */
  async purgeSeries({householdId,seriesId,stamp,check,afterMove=()=>{}}) {
    if (typeof stamp !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(stamp)) throw fail('invalid_id','Invalid purge stamp');
    return this.withSeriesLane(this.laneKey(householdId,seriesId),async()=>{
      this.assertWritable({householdId,seriesId});
      const current=await this.readSeries({householdId,seriesId});
      if (!current) throw fail('not_found','Series not found');
      await check(clone(current.document));
      const root=this.purgedRoot(householdId);
      ensureDir(root);
      let name=`${seriesId}-${stamp}`;
      for (let suffix=1; dirExists(path.join(root,name)); suffix+=1) name=`${seriesId}-${stamp}.${suffix}`;
      const source=this.seriesDir(householdId,seriesId);
      const target=path.join(root,name);
      let durable=true;
      try {
        this.moveFolder(source,target);
      } catch (error) {
        const moved=!dirExists(source) && dirExists(target);
        if (!moved) throw error;
        durable=false;
      }
      await afterMove();
      return {seriesId,title:current.document.title,purgedTo:`agendas/_purged/${name}`,durable};
    });
  }
  /** A weekly plan's write, kept for the legacy-list migration's backout (an installed plan edited before backout). */
  async mutatePlan({householdId,planId,expectedEtag,mutate}) { const located=await this.readPlan({householdId,planId}); if (!located) throw fail('not_found','Plan not found'); const seriesId=located.document.series_id; return this.withSeriesLane(this.laneKey(householdId,seriesId),async()=>{ this.assertWritable({householdId,seriesId}); const old=await this.readPlanInSeries({householdId,seriesId,planId}); if (!old || old.etag!==expectedEtag) throw fail('revision_conflict','Plan changed'); const next=await mutate(clone(old.document)); if (!next || next.plan_id!==planId || next.household_id!==householdId || next.series_id!==seriesId || next.week_of!==old.document.week_of || JSON.stringify(next.calendar)!==JSON.stringify(old.document.calendar) || JSON.stringify(next.seeded_from)!==JSON.stringify(old.document.seeded_from)) throw fail('invalid_document','Plan identity and calendar are immutable'); next.revision=old.document.revision+1; this.validateEmbeddedList(next.list); if (!validatePlan(next).valid) throw fail('invalid_document','Invalid plan'); saveYamlToPathAtomic(path.join(this.seriesDir(householdId,seriesId),'plans',`${planId}.yml`),this.encodeDocument(next,false),{durable:true}); return this.readPlanInSeries({householdId,seriesId,planId}); }); }
  /** Migration caller holds this repository's series lane and installed transition gate. */
  async installMigrationDocuments({series,plan}) {
    if (!validateSeries(series).valid || !validatePlan(plan).valid || series.household_id!==plan.household_id || series.series_id!==plan.series_id) throw fail('invalid_document','Invalid migration aggregates');
    this.validateEmbeddedList(series.defaults.list); this.validateEmbeddedList(plan.list);
    const dir=this.seriesDir(series.household_id,series.series_id);
    for (const [file,document,isSeries] of [[path.join(dir,'series.yml'),series,true],[path.join(dir,'plans',`${safe(plan.plan_id)}.yml`),plan,false]]) {
      const old=read(file);const encoded=this.encodeDocument(document,isSeries);
      if (old && JSON.stringify(old.document)!==JSON.stringify(encoded)) throw fail('revision_conflict','Migration output changed');
      if (!old) saveYamlToPathAtomic(file,encoded,{durable:true});
    }
    await this.readSeries({householdId:series.household_id,seriesId:series.series_id});
    await this.readPlanInSeries({householdId:plan.household_id,seriesId:plan.series_id,planId:plan.plan_id});
  }
}
