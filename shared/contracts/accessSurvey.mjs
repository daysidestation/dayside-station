// A selector can have several causes, but only one observed identity.
export const surveyKey = row => JSON.stringify([row.surfaceId, row.channel, row.operation ?? row.unresolvedRoute, row.variant]);
export const surveyPageSize = 100;
const causes = new Set(['undeclared', 'withoutRule', 'ambiguous', 'unboundTerminal']);

export function validSurveyPage(page, offset, total) {
  return page?.total === total && page.offset === offset && Array.isArray(page.discrepancies)
    && page.discrepancies.length === Math.min(surveyPageSize, total - offset)
    && page.discrepancies.every(row => row?.channel === 'http' && (typeof row.operation === 'string'
      || (row.operation === null && row.id === null && Number.isSafeInteger(row.unresolvedRoute) && row.unresolvedRoute > 0))
      && typeof row.variant === 'string' && Array.isArray(row.causes) && row.causes.length
      && row.causes.every(cause => causes.has(cause)));
}
