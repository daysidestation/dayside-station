import { LessonError } from './ports/LessonPorts.mjs';

export async function resolveReference(ref, { providers, fingerprint, snapshotPolicy, reportFailure }, sourceId, splitVerses=false) {
  const { code, query, id } = ref;
  if (!['SC','PX','WP'].includes(code) || typeof query !== 'string' || !query.trim() || query.length > 256) {
    throw new LessonError('Invalid reference');
  }
  let results;
  try {
    // Never send a student-supplied document ID to the provider. Resolve the
    // allowed query first and select within the resulting edition and chapter.
    const verses=code==='SC' && (splitVerses || !!ref.requestedSource);
    results = verses ? await providers[code](query.trim(),sourceId,true) : await providers[code](query.trim(), sourceId);
    if(ref.requestedSource)results=results.filter(item=>item.id===ref.requestedSource);
  } catch {
    reportFailure?.(code);
    return { id, matches: [], reason: 'Source unavailable' };
  }
  const matches = results.filter(item => !sourceId || item.id === sourceId).map(result => {
    const policy = snapshotPolicy?.[code];
    const canStore = result.canStore !== false && policy !== false &&
      (result.canStore === true || policy === true);
    return {
      ...result, canStore, approval: fingerprint({ code, query, result, canStore }),
      mode: canStore && result.material ? 'snapshot' : result.pinnedId ? 'pinned' : 'live',
    };
  });
  return matches.length ? { id, matches } : { id, matches, reason: 'No matching source' };
}

export function approvedReference(ref, review, beat) {
  const base = { id: ref.id, code: ref.code, query: ref.query, optional: ref.optional === true };
  const match = review.matches.find(item => item.approval === ref.approval);
  const assessed = beat.graded || beat.answerKey != null || ref.requiredForGrading === true;
  if (!match) {
    if (!review.matches.length && base.optional && !assessed) {
      return { ...base, mode: 'unavailable', reason: review.reason };
    }
    throw new LessonError('Review the source match');
  }
  const result = { ...base, sourceId: match.id, title: match.title, mode: match.mode };
  if (match.url) result.url = match.url;
  if (match.mode === 'snapshot') result.material = match.material;
  if (match.mode === 'pinned') result.pinnedId = match.pinnedId;
  if (match.mode === 'live') {
    if (assessed) throw new LessonError('Cannot grade against a mutable reference');
    if (!base.optional || ref.allowLive !== true) throw new LessonError('Approve as a live optional link');
  }
  return result;
}
