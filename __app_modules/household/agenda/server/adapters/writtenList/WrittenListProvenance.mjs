/**
 * IListProvenance for the written-list interchange shape (`agenda-plan/v2`):
 * `written_from` is the program version the list was built from and the
 * sha256 of what a screen sees in it, so two lists can be told apart without
 * reading them through.
 */
import { sha256Text } from '#system/utils/sha256.mjs';

function canonical(value) {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    const present = keys.filter((key) => value[key] !== undefined);
    return Object.fromEntries(present.map((key) => [key, canonical(value[key])]));
  }
  return value;
}

/** sha256 of the canonical JSON of what a screen sees in a written list. */
export function contentDigest(plan) {
  const content = {
    title: plan.title,
    participants: plan.participants,
    list: plan.list,
    activity_settings: plan.activity_settings,
  };
  return `sha256:${sha256Text(JSON.stringify(canonical(content)))}`;
}

export class WrittenListProvenance {
  of({ list, program }) {
    return { program_revision: program.revision, digest: contentDigest(list) };
  }
}
