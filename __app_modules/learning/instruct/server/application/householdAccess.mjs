// Who takes part in a lesson while the house has no separate sign-ins.
// The profile picked on a screen at home says who the learner is, as it does in School and Piano.
// The administrator teaches. Lesson approvals belong to other instructors, who have no part here.
export const householdAccess = {
  participant: async identity => identity.house === true && Boolean(identity.membership.storageKey),
  mediaEndpoint: async identity => identity.house === true || identity.membership.roles.some(role => role === 'owner' || role === 'admin'),
  mediaScope: async () => ({ listen: true, watch: true, present: true }),
  offersDirection: async () => false,
};
