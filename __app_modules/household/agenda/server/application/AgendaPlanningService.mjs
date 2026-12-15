import { WEEKDAYS } from '../../portable/occurrences.mjs';
import { isSeriesId, RESERVED_SERIES_IDS } from '../domain/ids.mjs';
import { isSeriesImage, validateProgram } from '../domain/programContract.mjs';

const fail=(code,message,errors)=>Object.assign(new Error(message),{code,...(errors ? {errors} : {})});
// The time a passed meeting's list is held; the same as a series moved onto a program.
const ROLLOVER='03:00';
const MAX_TITLE=120;

/** "Family Night!" -> "family-night"; the id a new series is given from its title. */
function slugOf(title) {
  const slug=title.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,60).replace(/-+$/,'');
  return slug || 'agenda';
}

/**
 * The agenda series themselves: listing, creating, archiving and purging them.
 * A new series is planned as one program (agenda-series/v2) from the start;
 * weekly plans are retired, and those already written are only read.
 */
export class AgendaPlanningService {
  constructor({repository,clock,logger,householdTimezone,programStore=null,aliases=null}) {
    if (!repository || typeof clock !== 'function' || !logger) {
      throw new Error('Repository, clock and logger required');
    }
    Object.assign(this,{repository,clock,logger,householdTimezone,programStore,aliases});
  }

  /**
   * A new series with an empty program (one empty section, no rows), meeting
   * weekly on `meetingDay` in the household's timezone. `seriesId` is
   * optional: by default it is made from the title, unused among the series.
   * `people` (the program's people entries) seeds who is always here.
   */
  async createSeries({householdId,title,meetingDay,seriesId=null,people=[]}) {
    if (typeof this.programStore?.installProgramDocuments!=='function' || !this.householdTimezone) {
      throw fail('feature_unavailable','Series creation is not installed');
    }
    const name=typeof title==='string' ? title.trim() : '';
    const errors=[];
    if (!name || name.length>MAX_TITLE) errors.push({field:'title',message:`1 to ${MAX_TITLE} characters`});
    if (!WEEKDAYS.includes(meetingDay)) errors.push({field:'meeting_day',message:'A day of the week'});
    if (seriesId!==null && !isSeriesId(seriesId)) errors.push({field:'series_id',message:RESERVED_SERIES_IDS.has(seriesId) ? 'This name is kept for the agendas folder' : 'Lower-case letters, digits and "-"'});
    if (!Array.isArray(people)) errors.push({field:'people',message:'A list of people'});
    if (errors.length) throw fail('invalid_request','Invalid series',errors);
    const taken=new Set(await this.programStore.listSeriesIds({householdId}));
    let id=seriesId;
    if (id===null) {
      const base=slugOf(name);
      id=base;
      for (let n=2; taken.has(id) || RESERVED_SERIES_IDS.has(id); n+=1) id=`${base}-${n}`;
    }
    const ids={householdId,seriesId:id};
    const now=new Date(this.clock()).toISOString();
    const series={
      schema:'agenda-series/v2',household_id:householdId,series_id:id,revision:0,title:name,status:'active',
      calendar:{frequency:'weekly',timezone:this.householdTimezone,meeting_day:meetingDay,rollover:ROLLOVER},
      created_at:now,updated_at:now,
    };
    const program={
      schema:'agenda-program/v1',household_id:householdId,series_id:id,revision:0,
      people:structuredClone(people),sections:[{uid:'main',rows:[]}],rows:{},occurrences:{},created_at:now,updated_at:now,
    };
    const checked=validateProgram(program);
    if (!checked.valid) throw fail('invalid_request','Invalid people',checked.errors);
    await this.programStore.withSeriesLane(ids,async()=>{
      if ((await this.programStore.listSeriesIds({householdId})).includes(id)) {
        throw fail('identity_conflict','A series with this id already exists');
      }
      await this.programStore.installProgramDocuments({...ids,series,program,history:{held:{},aliases:{}}});
    });
    this.logger.info?.('agenda.series.created',{householdId,seriesId:id,meetingDay});
    return this.repository.readSeries(ids);
  }
  /**
   * Set the series' picture (a media path or web address from the Lists image
   * picker), or clear it with null. Shown on the series' card and wherever its
   * list is shown without a picture of its own. Program series only.
   */
  async setSeriesImage({householdId,seriesId,expectedEtag,image}) {
    if (image!==null && !isSeriesImage(image)) {
      throw fail('invalid_request','Invalid picture',[{field:'image',message:'A media path or web address'}]);
    }
    const result=await this.repository.mutateSeries({householdId,seriesId,expectedEtag,mutate:old=>{
      if (!old) throw fail('not_found','Series not found');
      if (old.schema!=='agenda-series/v2') throw fail('series_not_migrated','This series still uses weekly plans');
      const next={...old,updated_at:new Date(this.clock()).toISOString()};
      if (image===null) delete next.image; else next.image=image;
      return next;
    }});
    this.logger.info?.('agenda.series.image',{householdId,seriesId,cleared:image===null});
    return result;
  }
  async archiveSeries({householdId,seriesId,expectedEtag}) {
    const result=await this.repository.mutateSeries({householdId,seriesId,expectedEtag,mutate:old=>{if (!old) throw fail('not_found','Series not found'); return {...old,status:'archived',updated_at:new Date(this.clock()).toISOString()};}});
    this.logger.info?.('agenda.series.archived',{householdId,seriesId});
    return result;
  }
  /**
   * Move an archived series out of the household's series, recoverably: the
   * folder goes to `agendas/_purged/`. The caller names the series by its
   * exact title, so a purge is never one mistyped id away.
   */
  async purgeSeries({householdId,seriesId,confirmTitle}) {
    // Fail closed: without the alias check and the program store's forget, a purge could orphan an alias or
    // leave stale op ids behind, so it is refused rather than run with either check skipped.
    if (typeof this.aliases?.registrationsFor!=='function' || typeof this.programStore?.forgetSeries!=='function') {
      throw fail('feature_unavailable','Series purge is not installed');
    }
    const stamp=new Date(this.clock()).toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z');
    const check=series=>{
      if (series.status!=='archived') throw fail('not_archived','Archive the series before purging it');
      if (typeof confirmTitle!=='string' || confirmTitle!==series.title) throw fail('title_mismatch','The confirmation does not match the series title');
      // A legacy list alias still names this series: purging would leave it pointing at nothing.
      const registered=this.aliases.registrationsFor(seriesId);
      if (registered.length) throw Object.assign(fail('alias_registered','A list alias still points at this series'),{aliases:registered});
    };
    // The program store remembers op ids per series; a series re-created under this id starts fresh.
    const afterMove=()=>this.programStore.forgetSeries({householdId,seriesId});
    const result=await this.repository.purgeSeries({householdId,seriesId,stamp,check,afterMove});
    this.logger.info?.('agenda.series.purged',{householdId,seriesId,purgedTo:result.purgedTo,durable:result.durable});
    if (!result.durable) this.logger.warn?.('agenda.series.purge_unsynced',{householdId,seriesId,purgedTo:result.purgedTo});
    return result;
  }
  async listSeries(args) { return this.repository.listSeries(args); }
  async readSeries(args) { return this.repository.readSeries(args); }
  async readPlan(args) { return this.repository.readPlanInSeries(args); }
  async listPlans(args) { return this.repository.listPlans(args); }
}
