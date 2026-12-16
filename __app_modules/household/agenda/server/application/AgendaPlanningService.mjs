import { WEEKDAYS } from '../../portable/occurrences.mjs';
import { isSeriesId, RESERVED_SERIES_IDS, ParticipantRef } from '../domain/ids.mjs';
import { isSeriesImage } from '../domain/programContract.mjs';
import { Series } from '../domain/entities/Series.mjs';
import { seriesDocumentOf, seriesEtag } from './SeriesProgramView.mjs';
import {SERIES_SLUG_LENGTH, SERIES_TITLE_MAX} from '../domain/agendaPolicy.mjs';

const fail=(code,message,errors)=>Object.assign(new Error(message),{code,...(errors ? {errors} : {})});
// The time a passed meeting closes on the day after it.
const ROLLOVER='03:00';

/** "Family Night!" -> "family-night"; the id a new series is given from its title. */
function slugOf(title) {
  const slug=title.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,SERIES_SLUG_LENGTH).replace(/-+$/,'');
  return slug || 'agenda';
}

/** A people entry (`{person: {kind, id}}`) or a reference (`user:<id>`) as a participant reference, or null. */
function refOf(entry) {
  if (typeof entry === 'string') return ParticipantRef.tryParse(entry)?.toString() ?? null;
  const person = entry?.person;
  if (!person || typeof person.kind !== 'string' || typeof person.id !== 'string') return null;
  return ParticipantRef.tryParse(`${person.kind}:${person.id}`)?.toString() ?? null;
}

/**
 * The agenda series themselves: listing, creating, archiving and purging
 * them, over the stored series. A series reads as its
 * v2 document (SeriesProgramView.seriesDocumentOf), with its version as the
 * ETag a change must name.
 */
export class AgendaPlanningService {
  /** `series`: ISeriesRepository (with `list` and `purge`). */
  constructor({series,clock,logger,householdTimezone}) {
    if (!series?.get || !series?.list || typeof clock !== 'function' || !logger) {
      throw new Error('Series repository, clock and logger required');
    }
    Object.assign(this,{series,clock,logger,householdTimezone});
  }

  /** `{document, etag}` of a series, or null when none is stored or it has no meeting day. */
  async record({householdId,seriesId}) {
    if (!await this.series.exists({householdId,seriesId})) return null;
    const aggregate=await this.series.get({householdId,seriesId});
    const document=seriesDocumentOf(aggregate,householdId);
    return document ? {document,etag:seriesEtag(aggregate.version)} : null;
  }

  /**
   * A new series with one empty section and no items, meeting weekly on
   * `meetingDay` in the household's timezone. `seriesId` is optional: by
   * default it is made from the title, unused among the series. `people`
   * (people entries or references) are the people who are always here.
   */
  async createSeries({householdId,title,meetingDay,seriesId=null,people=[]}) {
    if (!this.householdTimezone) {
      throw fail('feature_unavailable','Series creation is not installed');
    }
    const name=typeof title==='string' ? title.trim() : '';
    const errors=[];
    if (!name || name.length>SERIES_TITLE_MAX) errors.push({field:'title',message:`1 to ${SERIES_TITLE_MAX} characters`});
    if (!WEEKDAYS.includes(meetingDay)) errors.push({field:'meeting_day',message:'A day of the week'});
    if (seriesId!==null && !isSeriesId(seriesId)) errors.push({field:'series_id',message:RESERVED_SERIES_IDS.has(seriesId) ? 'This name is reserved' : 'Lower-case letters, digits and "-"'});
    const standing=Array.isArray(people) ? people.map(refOf) : null;
    if (!standing) errors.push({field:'people',message:'A list of people'});
    else standing.forEach((ref,index)=>{ if (!ref) errors.push({field:`people.${index}`,message:'A person'}); });
    if (errors.length) throw fail('invalid_request','Invalid series',errors);
    const taken=new Set(await this.series.list({householdId}));
    let id=seriesId;
    if (id===null) {
      const base=slugOf(name);
      id=base;
      // literal: the first suffix after the unsuffixed id
  for (let n=2; taken.has(id) || RESERVED_SERIES_IDS.has(id); n+=1) id=`${base}-${n}`;
    }
    if (taken.has(id)) throw fail('identity_conflict','A series with this id already exists');
    const series=Series.fromPlain({
      id,title:name,status:'active',
      recurrence:{timezone:this.householdTimezone,rolloverTime:ROLLOVER,rules:[{frequency:'weekly',day:meetingDay}]},
      sections:[{id:'main',title:'',items:[]}],items:[],standing:[...new Set(standing)],
    });
    try {
      await this.series.save({householdId,series,expectedVersion:0});
    } catch (error) {
      if (error.code==='stale_version') throw fail('identity_conflict','A series with this id already exists');
      throw error;
    }
    this.logger.info?.('agenda.series.created',{householdId,seriesId:id,meetingDay});
    return this.record({householdId,seriesId:id});
  }

  /** One change of a series' own fields, at the version its ETag names. */
  async change({householdId,seriesId,expectedEtag,change}) {
    if (!await this.series.exists({householdId,seriesId})) throw fail('not_found','Series not found');
    const current=await this.series.get({householdId,seriesId});
    if (seriesEtag(current.version)!==expectedEtag) throw fail('revision_conflict','Series changed');
    const next=Series.fromPlain(change(current.toPlain()),{version:current.version});
    try {
      await this.series.save({householdId,series:next,expectedVersion:current.version});
    } catch (error) {
      if (error.code==='stale_version') throw fail('revision_conflict','Series changed');
      throw error;
    }
    return this.record({householdId,seriesId});
  }

  /**
   * Set the series' picture (a media path or web address from the Lists image
   * picker), or clear it with null. Shown on the series' card and wherever its
   * list is shown without a picture of its own.
   */
  async setSeriesImage({householdId,seriesId,expectedEtag,image}) {
    if (image!==null && !isSeriesImage(image)) {
      throw fail('invalid_request','Invalid picture',[{field:'image',message:'A media path or web address'}]);
    }
    const result=await this.change({householdId,seriesId,expectedEtag,change:(plain)=>{
      const next={...plain};
      if (image===null) delete next.image; else next.image=image;
      return next;
    }});
    this.logger.info?.('agenda.series.image',{householdId,seriesId,cleared:image===null});
    return result;
  }

  async archiveSeries({householdId,seriesId,expectedEtag}) {
    const result=await this.change({householdId,seriesId,expectedEtag,change:(plain)=>({...plain,status:'archived'})});
    this.logger.info?.('agenda.series.archived',{householdId,seriesId});
    return result;
  }

  /**
   * Move an archived series out of the household's series, recoverably: the
   * series and its dates are set aside where the repository keeps purged
   * series, and can be restored by hand. The caller names the series by its exact title, so a purge is never one
   * mistyped id away.
   */
  async purgeSeries({householdId,seriesId,confirmTitle}) {
    if (typeof this.series.purge!=='function') {
      throw fail('feature_unavailable','Series purge is not installed');
    }
    const stamp=new Date(this.clock()).toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z');
    const check=series=>{
      if (series.status!=='archived') throw fail('not_archived','Archive the series before purging it');
      if (typeof confirmTitle!=='string' || confirmTitle!==series.title) throw fail('title_mismatch','The confirmation does not match the series title');
    };
    const result=await this.series.purge({householdId,seriesId,stamp,check});
    this.logger.info?.('agenda.series.purged',{householdId,seriesId,purgedTo:result.purgedTo,durable:result.durable});
    if (!result.durable) this.logger.warn?.('agenda.series.purge_unsynced',{householdId,seriesId,purgedTo:result.purgedTo});
    return result;
  }

  async listSeries({householdId}) {
    const records=[];
    for (const seriesId of await this.series.list({householdId})) {
      const record=await this.record({householdId,seriesId});
      if (record) records.push(record);
    }
    return records;
  }

  async readSeries(args) { return this.record(args); }
}
