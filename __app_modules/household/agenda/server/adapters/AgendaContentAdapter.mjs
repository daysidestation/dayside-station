import {weekOf} from '../domain/calendar.mjs';
import {formatMeetingLabel, occurrenceLabel} from '../../portable/labels.mjs';
import {currentOccurrence} from '../../portable/occurrences.mjs';
import {itemActions} from '../../portable/planEdits.mjs';
import {AgendaContentId, OccurrenceId} from '../domain/ids.mjs';

/** True when a list item can be shown: it plays, opens or lists something. */
function hasSomethingToPlay(item) {
  return itemActions(item).length > 0 || Boolean(item.list) || Boolean(item.android);
}

/**
 * A written list without the rows that have nothing to play (a pick never
 * made, a row whose source was down when the list was written), and their ids.
 * The written file keeps them; only the menu leaves them out.
 */
function withoutEmptyRows(plan) {
  const left = [];
  const sections = plan.list.sections.map((section) => {
    const items = section.items.filter((item) => {
      if (item.active === false || hasSomethingToPlay(item)) {
        return true;
      }
      left.push(item.uid);
      return false;
    });
    return {...section, items};
  });
  return {plan: {...plan, list: {...plan.list, sections}}, left};
}

const nav = (id, title) => ({id, title, itemType:'container', actions:{list:{contentId:id}}});

function commonFields(seriesId) {
  return {
    adminUrl: `/admin/content/agendas/${encodeURIComponent(seriesId)}`,
    resolveCapabilities: true,
    privateResponse: true,
    disableAutoCountdown: true,
    navigationPolicy: 'return-to-selected',
    fixedOrder: true,
  };
}

/** Agenda is a navigation source; it never supplies a media flattening operation. */
export class AgendaContentAdapter {
  source = 'agenda';
  acceptsListContext = true;
  prefixes = [];
  async getItem() { return null; }
  /**
   * `programs` ({store, service}) serves series planned as one program (v2);
   * without it every series is read as weekly plans.
   */
  /**
   * `householdId`: the installed household, for the series picture only (a
   * menu tile asks for it without a viewer). Without it no picture is given.
   */
  /**
   * `requestKeep(ids)`: asks the job to write a missing list, off the request
   * path (never awaited). A screen read itself writes nothing and takes no lane.
   */
  constructor({repository, projector, resolveHousehold, clock = () => new Date(), programs = null, logger = console, householdId = null, requestKeep = () => {}}) {
    if (!repository || !projector?.project || typeof resolveHousehold !== 'function' || typeof requestKeep !== 'function') throw new Error('Agenda source dependencies required');
    Object.assign(this,{repository,projector,resolveHousehold,clock,programs,logger,householdId,requestKeep});
    // Lists already reported for rows left out, so each is logged once.
    this.reportedEmpty = new Set();
    // Fallbacks already warned about, by series and meeting date.
    this.fallbacksLogged = new Set();
  }
  getCapabilities() { return ['listable']; }

  /**
   * The series' picture, for a menu row that points at the agenda and has no
   * picture of its own. Decorative: anything unreadable answers null.
   */
  async getThumbnailUrl(localId) {
    const seriesId = AgendaContentId.tryParse(String(localId || ''), {local: true})?.seriesId;
    if (!this.householdId || !seriesId) {
      return null;
    }
    try {
      return (await this.readProgramSeries({householdId: this.householdId, seriesId}))?.image ?? null;
    } catch {
      return null;
    }
  }
  async getList(address, {viewer,participantLaunchVersion = null} = {}) {
    const {seriesId, route, planId, occurrence} = listAddress(address);
    const householdId = await this.resolveHousehold({viewer,seriesId});
    let programSeries;
    try {
      programSeries = await this.readProgramSeries({householdId,seriesId});
    } catch (error) {
      return this.unreadableSeries({householdId, seriesId, route}, error);
    }
    if (programSeries) {
      const request = {householdId, seriesId, series:programSeries, route, planId, occurrence, viewer, participantLaunchVersion};
      const list = await this.programList(request);
      // The series' picture stands for every list of the series.
      return programSeries.image ? {...list, thumbnail: programSeries.image} : list;
    }
    const series = (await this.repository.readSeries({householdId,seriesId}))?.document;
    if (!series || (route === 'plans' && !planId)) throw Object.assign(new Error('Agenda series unavailable'),{code:'not_found'});
    const currentWeek = weekOf({instant:this.clock(),timezone:series.calendar.timezone});
    const plans = (await this.repository.listPlans({householdId,seriesId})).map(result=>result.document);
    const nav = (id,title) => ({id,title,itemType:'container',actions:{list:{contentId:id}}});
    const weeksId = AgendaContentId.forWeeks(seriesId).toString();
    const weeks = nav(weeksId,'Browse published weeks');
    const common = {adminUrl:`/admin/content/agendas/${encodeURIComponent(seriesId)}`,resolveCapabilities:true,privateResponse:true,disableAutoCountdown:true,navigationPolicy:'return-to-selected',fixedOrder:true};
    if (route === 'weeks') return {...common,id:weeksId,title:`${series.title} — Published weeks`,items:plans.filter(p=>p.state==='published').sort((a,b)=>b.week_of.localeCompare(a.week_of)).map(p=>nav(AgendaContentId.forPlan(seriesId, p.plan_id).toString(),p.week_of))};
    const plan = route === 'plans' ? plans.find(p=>p.plan_id===planId) : plans.find(p=>p.week_of===currentWeek);
    const prefix = `${series.title} — ${plan?.week_of || currentWeek}`;
    if (!plan || plan.state !== 'published' || series.status !== 'active') {
      const reason = series.status !== 'active' ? 'This series is archived.' : !plan ? 'No plan exists for this week.' : plan.state === 'draft' ? 'This week is not published.' : 'This week is cancelled or archived.';
      const id = route === 'plans' ? AgendaContentId.forPlan(seriesId, planId) : AgendaContentId.forCurrent(seriesId);
      return {...common,id:id.toString(),title:prefix,notice:`${plan?.week_of || currentWeek}: ${reason}`,items:[weeks]};
    }
    const preview = plan.week_of !== currentWeek;
    const menu = await this.projector.project({plan,viewer,preview,participantLaunchVersion});
    return {...common,...menu,notice:menu.items.length ? (preview ? 'Preview only; activities cannot be started.' : menu.notice) : 'This published plan is empty.',items:menu.items};
  }

  /* ---------- series planned as one program: lists written per meeting date ---------- */

  async readProgramSeries(ids) {
    if (!this.programs) {
      return null;
    }
    const found = await this.programs.store.readSeries(ids);
    if (found?.document.schema !== 'agenda-series/v2') {
      return null;
    }
    return found.document;
  }

  /**
   * A series file broken by hand still leaves the screen a way out: a notice,
   * and past weeks, which are read from history rather than the series file.
   */
  async unreadableSeries({householdId, seriesId, route}, error) {
    this.logger.warn?.('agenda.series.unreadable', {seriesId, code: error.code ?? null});
    const series = {title: seriesId};
    if (route === 'weeks') {
      return this.guarded({seriesId, series, route}, () => this.pastWeeks({householdId, seriesId, series}));
    }
    const notice = "This list can't be read right now.";
    return this.noListMenu({seriesId, series, notice});
  }

  /** Past weeks stay reachable on an archived series; only the current list is withdrawn. */
  async programList(request) {
    const {seriesId, series, route} = request;
    if (route === 'weeks') {
      return this.guarded(request, () => this.pastWeeks(request));
    }
    if (route === 'plans') {
      return this.guarded(request, () => this.listById(request));
    }
    if (series.status !== 'active') {
      return this.noListMenu({seriesId, series, notice:'This series is archived.'});
    }
    return this.currentList(request);
  }

  /** The menu a screen ends on when nothing can be shown: a notice and the way to past weeks. */
  noListMenu({seriesId, series, notice = 'No list is available.'}) {
    const id = AgendaContentId.forCurrent(seriesId).toString();
    const weeks = nav(AgendaContentId.forWeeks(seriesId).toString(), 'Past weeks');
    return {...commonFields(seriesId), id, title:series.title, notice, items:[weeks]};
  }

  /** Runs `read`; any failure ends on the no-list menu, logged without file paths. */
  async guarded({seriesId, series, route}, read) {
    try {
      return await read();
    } catch (error) {
      const failure = {seriesId, route: route ?? 'current', code: error.code ?? null};
      this.logger.warn?.('agenda.occurrence.unavailable', failure);
      return this.noListMenu({seriesId, series});
    }
  }

  /** A written list, or null when it is missing, broken by hand or cannot be read at all. */
  async readWritten({householdId, seriesId, planId}) {
    try {
      const found = await this.repository.readPlanInSeries({householdId, seriesId, planId});
      return found?.document ?? null;
    } catch (error) {
      if (error.code !== 'invalid_document') {
        this.logger.warn?.('agenda.occurrence.unreadable', {seriesId, planId, code: error.code ?? null});
      }
      return null;
    }
  }

  /**
   * Tonight's list, or the coming meeting's. A missing list (or one broken by
   * hand) is asked of the job, and meanwhile the newest readable list is
   * served with a notice, so a screen always has something to start.
   */
  async currentList(request) {
    return this.guarded(request, () => this.currentOrFallback(request));
  }

  async currentOrFallback(request) {
    const {householdId, seriesId} = request;
    const ids = {householdId, seriesId};
    let meeting;
    try {
      meeting = await this.programs.service.currentMeeting(ids);
    } catch (error) {
      return this.fallbackList({...request, date:null, error});
    }
    const date = meeting.current.date;
    // A bonus meeting (Phase 9) names its own list.
    const occurrence = meeting.current.occurrenceId ? OccurrenceId.parse(meeting.current.occurrenceId) : OccurrenceId.of(seriesId, date);
    const planId = occurrence.legacyPlanId();
    const plan = await this.readWritten({...ids, planId});
    if (!plan) {
      this.askForList(ids);
      // `pendingList` tells the screen the job is writing its list, so it asks again shortly.
      return {...await this.fallbackList({...request, date, error:null}), pendingList: true};
    }
    const label = occurrenceLabel(meeting.current);
    const menu = await this.projectList({...request, plan, label, preview:false});
    if (!meeting.current.bonus) this.compareWithSeries(ids, {date, revision: plan.revision});
    if (!menu.items.length && !meeting.alsoToday?.length) {
      return this.fallbackList({...request, date, error:null, reason:'nothing_to_show', tried:date});
    }
    // A further meeting the same day (a bonus): reached from this one.
    const also = meeting.current.isToday ? 'Also tonight' : `Also on ${formatMeetingLabel(meeting.current.heldOn ?? date)}`;
    for (const bonus of meeting.alsoToday ?? []) {
      const id = AgendaContentId.forOccurrence(OccurrenceId.parse(bonus.occurrenceId)).toString();
      menu.items.push(nav(id, `${also}: ${bonus.title || 'another meeting'}`));
    }
    if (meeting.skipped) {
      const skippedLabel = formatMeetingLabel(meeting.skipped);
      menu.notice = `No ${request.series.title} on ${skippedLabel}. Next: ${formatMeetingLabel(date)}.`;
    }
    return menu;
  }

  /** The side-by-side check of the list served (Phase 8), off the request path: never awaited, never thrown. */
  compareWithSeries(ids, list) {
    const compare = this.programs.service.compareMenu;
    if (typeof compare !== 'function') {
      return;
    }
    Promise.resolve().then(() => compare.call(this.programs.service, ids, list)).catch(() => {});
  }

  /** Asks the job for the missing list; a failure to ask never costs the screen its menu. */
  askForList(ids) {
    try {
      this.requestKeep(ids);
    } catch (error) {
      this.logger.warn?.('agenda.screen.keep_request_failed', {seriesId: ids.seriesId, code: error.code ?? null});
    }
  }

  async projectList({seriesId, plan: written, label, preview, viewer, participantLaunchVersion, launchable = true}) {
    const plan = this.showable({seriesId, plan: written});
    const menu = await this.projector.project({plan, viewer, preview, participantLaunchVersion, label, launchable});
    let notice = menu.notice;
    if (!menu.items.length) {
      notice = 'This list is empty.';
    } else if (preview) {
      notice = 'Preview only; activities cannot be started.';
    }
    return {...commonFields(seriesId), ...menu, notice, items:menu.items};
  }

  /** A written list as a screen can show it: rows with nothing to play are left out, never thrown on. */
  showable({seriesId, plan}) {
    if (plan.schema !== 'agenda-plan/v2') {
      return plan;
    }
    const {plan: shown, left} = withoutEmptyRows(plan);
    const key = `${seriesId}:${plan.plan_id}:${plan.revision}`;
    if (left.length && !this.reportedEmpty.has(key)) {
      this.reportedEmpty.add(key);
      this.logger.info?.('agenda.occurrence.rows_left_out', {seriesId, date: plan.meeting_on, rowIds: left});
    }
    return shown;
  }

  /**
   * The newest list on or before the current meeting that has something to
   * show (else any later one), with a notice; when there is none, or the
   * lists cannot be read, the no-list menu. Logged without file paths.
   */
  async fallbackList(request) {
    const {seriesId, series, date, error, reason = null} = request;
    // Screens on a fallback ask again until the list arrives: warn the first
    // time per series and meeting, debug on repeats.
    const fallbackKey = `${seriesId}\u0000${date}`;
    const repeat = this.fallbacksLogged.has(fallbackKey);
    this.fallbacksLogged.add(fallbackKey);
    this.logger[repeat ? 'debug' : 'warn']?.('agenda.occurrence.fallback', {
      seriesId,
      date,
      code: error?.code ?? null,
      reason: reason ?? (error ? 'unwritable' : 'missing'),
    });
    try {
      const menu = await this.firstShowable(request);
      if (menu) {
        return menu;
      }
    } catch (failure) {
      this.logger.warn?.('agenda.occurrence.fallback_failed', {seriesId, date, code: failure.code ?? null});
    }
    return this.noListMenu({seriesId, series});
  }

  async firstShowable({householdId, seriesId, series, date, tried = null, viewer}) {
    const ids = {householdId, seriesId};
    const bound = date ?? currentOccurrence({now:this.clock(), calendar:series.calendar}).date;
    const written = await this.programs.store.listOccurrences(ids);
    const readable = written.filter((entry) => entry.document && entry.date !== tried).reverse();
    const before = readable.filter((entry) => entry.date <= bound);
    const after = readable.filter((entry) => entry.date > bound);
    for (const entry of [...before, ...after]) {
      const plan = await this.readWritten({...ids, planId:OccurrenceId.of(seriesId, entry.date).legacyPlanId()});
      if (!plan) {
        continue;
      }
      const label = formatMeetingLabel(entry.date);
      // Played as plain items: a stand-in list is not the current meeting, so it is no launch source.
      const request = {seriesId, plan, label, preview:false, viewer, launchable:false};
      const menu = await this.projectList(request);
      if (menu.items.length) {
        this.logger.info?.('agenda.occurrence.fallback_served', {seriesId, date, served: entry.date});
        return {...menu, notice:`Showing ${label}'s list`};
      }
    }
    return null;
  }

  /** Held meetings, newest first, named by their meeting date. */
  async pastWeeks({householdId, seriesId, series}) {
    const history = await this.programs.store.readHistory({householdId, seriesId});
    const dates = Object.keys(history.held).sort().reverse();
    const items = dates.map((date) => {
      const planId = history.held[date].plan_id;
      return nav(listContentId(seriesId, planId).toString(), formatMeetingLabel(date));
    });
    const id = AgendaContentId.forWeeks(seriesId).toString();
    return {...commonFields(seriesId), id, title:`${series.title} — Past weeks`, items};
  }

  /**
   * A list by id: a retired weekly-plan id resolves through history aliases to
   * its meeting date. Anything but the current meeting's list is a preview.
   */
  async listById(request) {
    const {householdId, seriesId, series, planId, occurrence: byDate} = request;
    const ids = {householdId, seriesId};
    const history = await this.programs.store.readHistory(ids);
    if (!planId) {
      return this.noWrittenList({seriesId, series, id: AgendaContentId.forOccurrence(byDate).toString(), date: byDate.date});
    }
    const requested = AgendaContentId.forPlan(seriesId, planId);
    const listId = AgendaContentId.parse(requested.toString(), {aliases: history.aliases});
    const aliased = Object.hasOwn(history.aliases, planId) ? listId.occurrence?.date : undefined;
    const targetId = listId.occurrence?.legacyPlanId() ?? planId;
    const plan = await this.readWritten({...ids, planId:targetId});
    const date = plan?.meeting_on ?? aliased ?? heldDateOf(history, targetId);
    if (!plan) {
      // A written list's id answers in its occurrence's spelling; a retired plan id as it was asked.
      const id = (OccurrenceId.tryParse(planId, {seriesId}) ? listContentId(seriesId, planId) : requested).toString();
      return this.noWrittenList({seriesId, series, id, date});
    }
    const meeting = await this.meetingOrNull(ids);
    const current = meeting?.current ?? null;
    // The current meeting's list, or a further meeting's on its day (a bonus, by its id), launches; any other is a preview.
    const shown = new Set(current ? [current.occurrenceId ?? OccurrenceId.of(seriesId, current.date).toString(), ...(meeting.alsoToday ?? []).map((bonus) => bonus.occurrenceId)] : []);
    const isCurrent = Boolean(listId.occurrence) && listId.occurrence.seriesId === seriesId && plan.schema === 'agenda-plan/v2'
      && plan.meeting_on === listId.occurrence.date && shown.has(listId.occurrence.toString());
    const label = isCurrent ? occurrenceLabel(current) : (formatMeetingLabel(date) ?? plan.week_of);
    return this.projectList({...request, plan, label, preview:!isCurrent});
  }

  noWrittenList({seriesId, series, id, date}) {
    const notice = `No list for ${formatMeetingLabel(date) ?? 'that meeting'}.`;
    const weeks = nav(AgendaContentId.forWeeks(seriesId).toString(), 'Past weeks');
    return {...commonFields(seriesId), id, title:series.title, notice, items:[weeks]};
  }

  async meetingOrNull(ids) {
    try {
      return await this.programs.service.currentMeeting(ids);
    } catch {
      return null;
    }
  }

}

/**
 * `{seriesId, route, planId}` of a list address, with or without `agenda:`:
 * the series, `current`, `weeks`, or a list (`plans`): an occurrence by date
 * (`<series>/<date>`, read by its written list's plan id) or by plan id (the
 * spelling before Phase 8, and retired weekly plans). Anything else is `not_found`.
 */
function listAddress(address) {
  const parsed = AgendaContentId.tryParse(String(address ?? ''), {local: true});
  if (!parsed) {
    throw Object.assign(new Error('Invalid Agenda address'), {code:'not_found'});
  }
  if (parsed.route === 'series') return {seriesId: parsed.seriesId, route: undefined, planId: undefined};
  if (parsed.route === 'current' || parsed.route === 'weeks') return {seriesId: parsed.seriesId, route: parsed.route, planId: undefined};
  if (parsed.planId !== undefined) return {seriesId: parsed.seriesId, route: 'plans', planId: parsed.planId};
  // A further meeting of a day (a bonus) has its own written list, `occ-<date>-<n>`.
  const {occurrence} = parsed;
  return {seriesId: parsed.seriesId, route: 'plans', planId: occurrence.legacyPlanId(), occurrence};
}

/** A list's content id: an occurrence in its own spelling, else the plan id. */
function listContentId(seriesId, planId) {
  const occurrence = OccurrenceId.tryParse(planId, {seriesId});
  return occurrence ? AgendaContentId.forOccurrence(occurrence) : AgendaContentId.forPlan(seriesId, planId);
}

/** The meeting date history records for a held plan id. */
function heldDateOf(history, planId) {
  const entry = Object.entries(history.held).find(([, held]) => held.plan_id === planId);
  return entry?.[0];
}
