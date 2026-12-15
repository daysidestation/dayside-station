import { readTextFromPath } from '#system/utils/FileIO.mjs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { AgendaResourceAliases } from '../AgendaResourceAliases.mjs';
const phases = new Set(['prepared', 'identities', 'installed', 'owned', 'retired', 'complete', 'backout-prepared', 'backout-exported', 'backed-out', 'aborting', 'aborted']);
const agendaPhases = new Set(['owned', 'retired', 'complete', 'backout-prepared', 'backout-exported']);
const fail = code => {
  throw Object.assign(Error('Migration ownership unavailable'), {
    code
  });
};
export function readOwnership(manifestPath, {
  householdId,
  aliases
}) {
  const value = JSON.parse(readTextFromPath(manifestPath));
  if (value?.schema !== 'agenda-migration-ownership/v1' || value.householdId !== householdId || !phases.has(value.phase) || !/^\w[\w.-]*$/.test(value.seriesId) || !/^\w[\w.-]*$/.test(value.planId) || !/^[a-f0-9]{64}$/.test(value.digest) || JSON.stringify(value.aliases) !== JSON.stringify(aliases) || aliases.some(a => a.canonicalContentId !== `agenda:${value.seriesId}`)) fail('ownership_unavailable');
  const {
    digest,
    ...review
  } = JSON.parse(readTextFromPath(path.join(`${manifestPath}.transactions`, value.digest, 'review.json')));
  if (digest !== value.digest || createHash('sha256').update(JSON.stringify(review)).digest('hex') !== digest || review.householdId !== householdId || review.seriesId !== value.seriesId || review.documents?.plan?.plan_id !== value.planId || JSON.stringify(review.aliases) !== JSON.stringify(aliases)) fail('ownership_unavailable');
  if (value.phase.startsWith('backout-') && (!/^[a-f0-9]{64}$/.test(value.backoutHash) || typeof value.backoutPlanId !== 'string')) fail('ownership_unavailable');
  return value;
}
/** Phases after which the migration never changes again: ownership is settled for good. */
const finishedPhases = new Set(['complete', 'retired']);

/**
 * A finished migration, read once at construction: it guards nothing and reads
 * no file again. The manifest and its large review file may then be archived
 * and deleted while this process runs. Its aliases keep the decision they had
 * at boot, without a file read, until the process restarts.
 */
function finishedOwnership({ state, aliases, logger }) {
  let transitioning = false;
  const resourceAliases = new AgendaResourceAliases({
    registrations: aliases,
    authority: () => agendaPhases.has(state.phase)
  });
  logger?.info?.('agenda.ownership.retired', { seriesId: state.seriesId, phase: state.phase });
  return {
    // This process settled the migration from the manifest at boot and never reads it again.
    settledAtBoot: true,
    aliases: resourceAliases,
    read: () => structuredClone(state),
    assertLegacyWritable({
      kind,
      id
    }) {
      if (!aliases.some(a => a.kind === kind && a.id === id)) return;
      if (transitioning) fail('migration_busy');
      if (resourceAliases.resolve({
        kind,
        id
      })) fail('resource_moved');
    },
    assertAgendaWritable() {},
    assertSharedWritable() {
      if (transitioning) fail('migration_busy');
    },
    async withTransition(fn) {
      if (transitioning) fail('migration_busy');
      transitioning = true;
      try {
        return await fn();
      } finally {
        transitioning = false;
      }
    }
  };
}

/** The manifest at boot, or null when it cannot be read (then every check reads it, as before). */
function readAtBoot(manifestPath, { householdId, aliases, logger }) {
  if (!manifestPath) return null;
  try {
    return readOwnership(manifestPath, { householdId, aliases });
  } catch (error) {
    logger?.warn?.('agenda.ownership.unreadable_at_boot', { code: error.code ?? null, message: error.message });
    return null;
  }
}

/** One live adapter, injected into the one alias object used by reads and writes. */
export function createMigrationOwnership({
  manifestPath = null,
  aliases = [],
  householdId,
  logger = null
}) {
  const atBoot = readAtBoot(manifestPath, { householdId, aliases, logger });
  if (atBoot && finishedPhases.has(atBoot.phase)) {
    return finishedOwnership({ state: atBoot, aliases, logger });
  }
  let transitioning = false;
  const read = () => readOwnership(manifestPath, {
    householdId,
    aliases
  });
  const resourceAliases = new AgendaResourceAliases({
    registrations: aliases,
    authority: () => manifestPath ? agendaPhases.has(read().phase) : false
  });
  const manages = seriesId => aliases.some(a => a.canonicalContentId === `agenda:${seriesId}`);
  return {
    // Unfinished or unreadable at boot: every check reads the manifest, so it must stay.
    settledAtBoot: false,
    aliases: resourceAliases,
    read,
    assertLegacyWritable({
      kind,
      id
    }) {
      if (!aliases.some(a => a.kind === kind && a.id === id)) return;
      if (transitioning) fail('migration_busy');
      if (resourceAliases.resolve({
        kind,
        id
      })) fail('resource_moved');
    },
    assertAgendaWritable({
      seriesId
    }) {
      if (manages(seriesId) && (!manifestPath || !['owned', 'retired', 'complete'].includes(read().phase))) fail('resource_moved');
    },
    assertSharedWritable() {
      if (transitioning) fail('migration_busy');
      if (manifestPath) {
        const phase = read().phase;
        if (phase.startsWith('backout-') || phase === 'aborting') fail('migration_busy');
      }
    },
    async withTransition(fn) {
      if (transitioning) fail('migration_busy');
      transitioning = true;
      try {
        return await fn();
      } finally {
        transitioning = false;
      }
    }
  };
}
