import { followUpStatus, keptCounts } from "../../domain/review/reviewRules.mjs";

/** One row of the review list. */
export function presentRow(doc, today) {
  const followUp = followUpStatus(doc, today);
  return {
    id: doc.id,
    question: doc.question,
    status: doc.status,
    createdAt: doc.createdAt,
    cursor: doc.cursor,
    dueOn: doc.followUp?.dueOn ?? null,
    completedAt: doc.followUp?.completedAt ?? null,
    followUpState: followUp.state,
    noReturn: followUp.noReturn,
  };
}

/** A whole review for its owner. The owner key stays on the server. */
export function presentReview(doc, today) {
  const { ownerKey, ...rest } = doc;
  const followUp = followUpStatus(doc, today);
  return { ...rest, followUpState: followUp.state, noReturn: followUp.noReturn, kept: keptCounts(doc) };
}
