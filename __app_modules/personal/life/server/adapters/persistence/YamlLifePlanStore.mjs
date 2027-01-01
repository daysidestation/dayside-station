import path from 'path';
import { isDeepStrictEqual } from 'node:util';
import { fileExists, getLinkStatsIfPresent, listDirs, readYamlFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { canonical, isRecord } from '#system/utils/canonicalJson.mjs';
import { LifePlan } from "../../domain/entities/LifePlan.mjs";
import { ILifePlanRepository } from "../../application/ports/ILifePlanRepository.mjs";

const pick = (value, fields) => typeof value === 'string' ? value : Object.fromEntries(fields.map(field => [field, value[field]]));

const dehydratePurpose = value => pick(value, ['statement', 'adopted', 'last_reviewed', 'review_cadence', 'notes', 'grounded_in']);
const dehydrateGoal = value => pick(value, ['id', 'name', 'state', 'quality', 'why', 'sacrifice', 'deadline', 'metrics', 'audacity', 'milestones', 'state_history', 'dependencies', 'avoids_nightmare', 'nightmare_proximity', 'retrospective', 'achieved_date', 'failed_date', 'abandoned_reason', 'paused_reason', 'resume_conditions', ...(value.tracking ? ['tracking'] : [])]);
const dehydrateBelief = value => pick(value, ['id', 'if', 'then', 'state', 'confidence', 'foundational', 'signals', 'evidence_history', 'evidence_quality', 'depends_on', 'state_history', 'origin']);
const dehydrateValue = value => pick(value, ['id', 'name', 'rank', 'description', 'justified_by', 'conflicts_with', 'alignment', 'drift_history']);
const dehydrateQuality = value => pick(value, ['id', 'name', 'description', 'principles', 'rules', 'grounded_in', 'shadow', 'shadow_state', 'last_shadow_check']);
const dehydrateRule = value => pick(value, ['id', 'trigger', 'action', 'quality_id', 'state', 'times_triggered', 'times_followed', 'times_helped']);
const dehydrateDependency = value => pick(value, ['type', 'blocked_goal', 'requires_goal', 'awaits_event', 'resource', 'threshold', 'current', 'status', 'reason', 'overridden']);
const dehydrateLifeEvent = value => pick(value, ['id', 'type', 'subtype', 'name', 'status', 'impact_type', 'duration_type', 'expected_date', 'actual_date', 'impact', 'resolution', 'signals', 'notes']);
const dehydrateAntiGoal = value => pick(value, ['id', 'nightmare', 'grounded_in_beliefs', 'motivates_goals', 'warning_signals', 'proximity', 'origin']);
const dehydrateCycle = value => pick(value, ['id', 'cadence_level', 'start_date', 'end_date', 'status', 'targets', 'retrospective']);
const dehydrateCeremonyRecord = value => pick(value, ['type', 'date', 'cycle_id', 'responses', 'observations', 'duration_minutes']);
const dehydrateFeedback = value => pick(value, ['date', 'cycle_id', 'type', 'content', 'related_goals', 'related_beliefs', 'related_rules']);

function dehydrateLifePlan(plan) {
  return {
    purpose: plan.purpose ? dehydratePurpose(plan.purpose) : null,
    goals: plan.goals.map(dehydrateGoal),
    beliefs: plan.beliefs.map(dehydrateBelief),
    values: plan.values.map(dehydrateValue),
    qualities: plan.qualities.map(dehydrateQuality),
    rules: plan.rules.map(dehydrateRule),
    dependencies: plan.dependencies.map(dehydrateDependency),
    life_events: plan.life_events.map(dehydrateLifeEvent),
    anti_goals: plan.anti_goals.map(dehydrateAntiGoal),
    cycles: plan.cycles.map(dehydrateCycle),
    ceremony_records: plan.ceremony_records.map(dehydrateCeremonyRecord),
    feedback: plan.feedback.map(dehydrateFeedback),
    cadence: plan.cadence,
    ceremonies: plan.ceremonies,
    value_mapping: plan.value_mapping,
  };
}

const collections = ['goals', 'beliefs', 'values', 'qualities', 'rules', 'dependencies',
  'life_events', 'anti_goals', 'cycles', 'ceremony_records', 'feedback'];
const named = ['goals', 'values', 'qualities', 'life_events'];

function checkPlan(data) {
  if (!isRecord(data) || !Object.keys(data).length) throw new Error('Invalid LifePlan YAML: expected a non-empty mapping');
  if (data.purpose != null && typeof data.purpose !== 'string' && !isRecord(data.purpose)) throw new Error('Invalid LifePlan purpose');
  for (const key of collections) {
    if (data[key] == null) continue;
    const valid = row => isRecord(row) || (named.includes(key) && typeof row === 'string');
    if (!Array.isArray(data[key]) || !data[key].every(valid)) {
      throw new Error(`Invalid LifePlan collection: ${key}`);
    }
  }
  return data;
}

function hydratePlan(data) {
  const input = { ...data };
  if (typeof data.purpose === 'string') input.purpose = { statement: data.purpose };
  for (const key of named) {
    if (data[key]) input[key] = data[key].map(row => typeof row === 'string' ? { name: row } : row);
  }
  return new LifePlan(input);
}

function readPlan(file) {
  const existing = getLinkStatsIfPresent(file);
  if (!existing) return null;
  if (!existing.isFile()) throw new Error('LifePlan path is not a regular file');
  return checkPlan(readYamlFromPath(file));
}

// Match the domain's ID-less records by their original event or dependency.
// Reordering goals and values must never transfer notes to a different item.
function rowKey(section, row) {
  if (typeof row === 'string') return JSON.stringify(['name', row]);
  if (row.id != null && row.id !== '') return JSON.stringify(['id', row.id]);
  if (section === 'dependencies' && (row.blocked_goal || row.requires_goal || row.awaits_event || row.resource)) {
    return JSON.stringify([row.type, row.blocked_goal, row.requires_goal, row.awaits_event, row.resource]);
  }
  if (section === 'ceremony_records' && (row.date || row.cycle_id)) return JSON.stringify([row.date, row.cycle_id, row.type]);
  if (section === 'feedback' && (row.date || row.cycle_id || row.content)) return JSON.stringify([row.date, row.cycle_id, row.type || 'observation', row.content]);
  if (row.name) return JSON.stringify(['name', row.name]);
  if (section === 'beliefs' && (row.if || row.then)) return JSON.stringify(['belief', row.if, row.then]);
  return undefined;
}

function mergePlan(previous, update, plan, sources) {
  const merged = { ...previous, ...update };
  if (update.purpose != null && isRecord(previous.purpose)) {
    const purpose = typeof update.purpose === 'string' ? { statement: update.purpose } : update.purpose;
    merged.purpose = { ...previous.purpose, ...purpose };
  }
  if (typeof previous.purpose === 'string' && isDeepStrictEqual(plan.purpose, hydratePlan({ purpose: previous.purpose }).purpose)) {
    merged.purpose = previous.purpose;
  }
  for (const key of collections) {
    if (previous[key] === null && update[key]?.length === 0) merged[key] = null;
    if (!update[key] || !previous[key]) continue;
    const byKey = new Map();
    const repeated = new Set();
    for (const row of previous[key]) {
      const id = rowKey(key, row);
      if (!byKey.has(id)) byKey.set(id, []);
      else repeated.add(id);
      byKey.get(id).push(row);
    }
    // Inserting a new namesake before an existing row must leave that row's
    // annotations available until the original entity is processed.
    const reserved = new Set(plan[key].map(entity => sources.get(entity)?.key));
    merged[key] = update[key].map((row, index) => {
      const entity = plan[key][index];
      const source = sources.get(entity);
      const id = source && row.id == null ? source.key : rowKey(key, row);
      const matches = byKey.get(id);
      if (!matches?.length || (!source && (id === undefined || reserved.has(id)))) return row;

      // Same-name and unnamed entities can be reordered. Only an exact source
      // match can identify those rows, never their position after the edit.
      let position = 0;
      if (repeated.has(id) || id === undefined) {
        position = matches.findIndex(candidate => canonical(candidate) === source?.original);
        if (position < 0) throw new Error(`Ambiguous LifePlan row in ${key}`);
      }
      const [prior] = matches.splice(position, 1);
      if (typeof row === 'string') return isRecord(prior) ? { ...prior, name: row } : row;
      if (typeof prior === 'string') {
        return isDeepStrictEqual(entity, hydratePlan({ [key]: [prior] })[key][0]) ? prior : row;
      }
      return { ...prior, ...row };
    });
  }
  return merged;
}

export class YamlLifePlanStore extends ILifePlanRepository {
  #basePath;
  #sources = new WeakMap();

  constructor({ basePath }) {
    super();
    this.#basePath = basePath;
  }

  load(username) {
    const data = readPlan(this.#filePath(username));
    if (!data) return null;
    const plan = hydratePlan(data);
    this.#rememberRows(plan, data);
    return plan;
  }

  save(username, lifePlan) {
    const filePath = this.#filePath(username);
    const data = lifePlan instanceof LifePlan ? dehydrateLifePlan(lifePlan) : lifePlan;
    const previous = readPlan(filePath) ?? {};
    const merged = mergePlan(previous, checkPlan(data), lifePlan, this.#sources);
    saveYamlToPathAtomic(filePath, merged, { preserveMode: true });
    this.#rememberRows(lifePlan, merged);
  }

  #rememberRows(plan, data) {
    for (const key of collections) {
      plan[key]?.forEach((entity, index) => {
        if (typeof entity !== 'object') return;
        const row = data[key][index];
        this.#sources.set(entity, { key: rowKey(key, row), original: canonical(row) });
      });
    }
  }

  /**
   * List usernames that have a lifeplan.yml under the base path.
   * @returns {string[]}
   */
  listUsernames() {
    return listDirs(this.#basePath)
      .filter(username => fileExists(path.join(this.#basePath, username, 'lifeplan.yml')));
  }

  #filePath(username) {
    return path.join(this.#basePath, username, 'lifeplan.yml');
  }
}
