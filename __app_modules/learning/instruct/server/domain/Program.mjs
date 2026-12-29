import { ValidationError, DomainInvariantError } from '#domains/core/errors/index.mjs';

function requireValue(valid, message) {
  if (!valid) throw new ValidationError(message, { code: 'invalid_program' });
}

export function fields(value, allowed) {
  requireValue(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every(key => allowed.includes(key)), 'Unexpected lesson fields');
}

export function checkId(value) {
  requireValue(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value), 'Invalid identifier');
}

function text(value, label, limit = 160) {
  requireValue(typeof value === 'string' && value.trim() && value.length <= limit
    && !/(?:[a-z]+:\/\/|data:|bearer\s|(?:token|password|secret)=)/i.test(value), 'Check ' + label);
}

function collection(values, min = 0) {
  requireValue(Array.isArray(values) && values.length >= min && values.length <= 200, 'Check lesson items');
}

export function clipId(id) {
  return typeof id === 'string' && id.length <= 400 && /\.(mp4|webm|mov|m4v)$/i.test(id)
    && id.startsWith('files:video/clips/') && id.slice(6).split('/').every(part => part && !part.startsWith('.')
      && !/[\\%:#?|\x00-\x1f]/.test(part));
}

function clip(value) {
  const { args, waitFor, display } = value;
  requireValue(waitFor === 'instructor' && ['overlay', 'screen'].includes(display), 'Check clip display or hold');
  fields(args, ['text', 'resource', 'start', 'end', 'speed', 'loop', 'mix']);
  fields(args.resource, ['id', 'revision']);
  requireValue(clipId(args.resource.id), 'Choose a video clip');
  text(args.resource.revision, 'clip revision');
  if ('text' in args) text(args.text, 'cue text', 500);
  requireValue(Number.isFinite(args.start) && args.start >= 0 && (!('end' in args)
    || (Number.isFinite(args.end) && args.end > args.start)), 'Check clip start and end times');
  requireValue([0.5, 0.75, 1, 1.25, 1.5, 2].includes(args.speed) && ['muted', 'quiet', 'original'].includes(args.mix)
    && typeof args.loop === 'boolean', 'Check clip speed, audio and repeat');
}

function cue(value) {
  fields(value, ['operation', 'args', 'waitFor', 'favorite', 'privateNotes', ...(value?.operation === 'clip' ? ['display'] : [])]);
  if ('privateNotes' in value) text(value.privateNotes, 'private notes', 2000);
  if ('favorite' in value) requireValue(typeof value.favorite === 'boolean', 'Invalid favorite');
  if (value.operation === 'clip') return clip(value);
  requireValue(['prompt', 'demonstrate', 'practice'].includes(value.operation), 'Unknown cue');
  if (value.operation === 'prompt') text(value.args?.text, 'cue text', 500);
  if ('waitFor' in value) requireValue(['participant', 'instructor', 'outcome'].includes(value.waitFor), 'Unknown cue condition');
  if ('args' in value) {
    fields(value.args, ['text', 'source']);
    if ('source' in value.args) requireValue(value.args.source === 'instructor', 'Unknown cue source');
    if ('text' in value.args) text(value.args.text, 'cue text', 500);
  }
}

export function copyCue(value) {
  cue(value);
  const { favorite, ...copy } = structuredClone(value);
  return copy;
}

function config(value) {
  fields(value, ['instructions', 'tempo', 'material']);
  if ('instructions' in value) text(value.instructions, 'instructions', 2000);
  if ('tempo' in value) requireValue(Number.isInteger(value.tempo) && value.tempo >= 20 && value.tempo <= 400, 'Check tempo');
  if ('material' in value) {
    const ref = value.material;
    fields(ref, ['owner', 'id', 'revision']);
    checkId(ref.owner);
    text(ref.id, 'material');
    text(ref.revision, 'material revision');
  }
}

function validateActivity(activity, slots) {
  fields(activity, ['slotId', 'section', 'provider', 'config', 'cues', 'selection', 'progression', 'retry', 'alternatives', 'fallback']);
  checkId(activity.slotId);
  requireValue(!slots.has(activity.slotId), 'Duplicate slot');
  slots.add(activity.slotId);
  text(activity.provider, 'provider');
  config(activity.config);
  if ('alternatives' in activity) {
    collection(activity.alternatives);
    activity.alternatives.forEach(config);
  }
  if ('fallback' in activity) requireValue(['hold', 'omit', 'request'].includes(activity.fallback), 'Unknown fallback');
  if ('section' in activity) text(activity.section, 'section');
  if ('selection' in activity) requireValue(['repeat', 'rotate', 'next', 'pick'].includes(activity.selection), 'Unknown selection');
  if ('progression' in activity) requireValue(['calendar', 'attendance', 'completion', 'mastery', 'instructor'].includes(activity.progression), 'Unknown progression');
  if ('retry' in activity) {
    fields(activity.retry, ['maxAttempts', 'fallback']);
    const { maxAttempts, fallback } = activity.retry;
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10 || fallback !== 'review') {
      throw new DomainInvariantError('Automatic loop requires 1–10 attempts and review', { code: 'invalid_program' });
    }
  }
  if ('cues' in activity) {
    collection(activity.cues);
    activity.cues.forEach(cue);
  }
}

export const plansOf = value => value.plans ?? [value];

function header(value) {
  checkId(value.id);
  text(value.title, 'title');
  if ('goals' in value) {
    collection(value.goals);
    value.goals.forEach(goal => text(goal, 'goal', 500));
  }
}

export function validateDefinition(value, revision) {
  const base = ['id', 'title', 'goals'];
  if (revision !== undefined) base.push('revision');
  fields(value, [...base, 'plans', 'pacing', 'activities', 'prerequisites']);
  if (revision !== undefined) requireValue(value.revision === revision, 'Missing published revision');
  if ('plans' in value) {
    fields(value, [...base, 'plans', 'pacing']);
    header(value);
    if ('pacing' in value) requireValue(['weekly', 'daily', 'self-paced'].includes(value.pacing), 'Unknown pacing');
    collection(value.plans, 1);
  }
  const earlier = new Set();
  for (const plan of plansOf(value)) {
    fields(plan, [...base, 'activities', 'prerequisites']);
    header(plan);
    if (revision !== undefined) requireValue(plan.revision === revision, 'Invalid lesson revision');
    requireValue(!earlier.has(plan.id), 'Duplicate lesson');
    if ('prerequisites' in plan) {
      collection(plan.prerequisites);
      requireValue(plan.prerequisites.every(id => earlier.has(id)), 'A prerequisite must be an earlier lesson');
    }
    earlier.add(plan.id);
    collection(plan.activities, 1);
    const slots = new Set();
    plan.activities.forEach(activity => validateActivity(activity, slots));
  }
}

export function validateRecord(row) {
  fields(row, ['id', 'revision', 'draft', 'versions', 'adoptedRevision', 'retired']);
  checkId(row.id);
  requireValue(Array.isArray(row.versions) && Number.isSafeInteger(row.revision) && row.revision > 0
    && row.revision >= row.versions.length && typeof row.retired === 'boolean', 'Invalid program state');
  validateDefinition(row.draft);
  requireValue(row.id === row.draft.id && (row.adoptedRevision === null || (Number.isInteger(row.adoptedRevision)
    && row.adoptedRevision >= 1 && row.adoptedRevision <= row.versions.length)), 'Invalid adopted revision');
  row.versions.forEach((value, index) => {
    validateDefinition(value, index + 1);
    requireValue(value.id === row.id && Boolean(value.plans) === Boolean(row.draft.plans), 'Invalid revision identity');
  });
}

export function checkRevision(row, expected) {
  requireValue(Number.isSafeInteger(expected) && expected >= 0, 'Invalid edit revision');
  if ((row?.revision ?? 0) !== expected) {
    throw new DomainInvariantError('Stale revision. Reload the Library.', { code: 'stale_revision' });
  }
}

export function pinned(row, revision) {
  const value = Number.isSafeInteger(revision) && row?.versions[revision - 1];
  requireValue(value, 'Unknown published revision');
  return value;
}

export function changeProgram(current, expected, { draft, publish, adopt, retire }) {
  checkRevision(current, expected);
  if (current?.retired) throw new DomainInvariantError('Program retired', { code: 'retired' });
  requireValue(current || draft, 'Unknown program');
  const row = structuredClone(current ?? { id: draft.id, versions: [], retired: false, adoptedRevision: null });
  row.revision = expected + 1;
  if (draft) {
    requireValue(!current || Boolean(current.draft.plans) === Boolean(draft.plans), 'Cannot change the type of a lesson');
    row.draft = structuredClone(draft);
    if (publish) {
      const version = structuredClone(draft);
      version.revision = row.versions.length + 1;
      for (const plan of plansOf(version)) {
        plan.revision = version.revision;
        for (const activity of plan.activities) if (activity.cues) activity.cues = activity.cues.map(copyCue);
      }
      row.versions.push(version);
    }
  } else if (retire) row.retired = true;
  else row.adoptedRevision = pinned(row, adopt).revision;
  validateRecord(row);
  return row;
}

// Only preparation choices may change a resolved copy. Never replace a slot,
// introduce a new provider or accept runtime bindings through an override.
export function resolvePlan(value, overrides = {}) {
  fields(overrides, ['planId', 'mode', 'bySlot']);
  const { planId, mode = 'instructor-led', bySlot = {} } = overrides;
  requireValue(['independent', 'supervised', 'instructor-led'].includes(mode), 'Unknown mode');
  const plans = plansOf(value);
  const plan = structuredClone(planId === undefined ? plans[0] : plans.find(item => item.id === planId));
  requireValue(plan, 'Unknown lesson');
  fields(bySlot, plan.activities.map(item => item.slotId));
  for (const activity of plan.activities) {
    if (Object.hasOwn(bySlot, activity.slotId)) {
      const replacement = bySlot[activity.slotId];
      config(replacement);
      activity.config = { ...activity.config, ...structuredClone(replacement) };
    }
    if (activity.cues) activity.cues = activity.cues.filter(item => mode !== 'independent'
      || (item.operation !== 'demonstrate' && item.waitFor !== 'instructor' && item.args?.source !== 'instructor')).map(item => {
      const copy = copyCue(item);
      if (mode === 'independent') delete copy.privateNotes;
      return copy;
    });
  }
  return plan;
}
