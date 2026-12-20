/**
 * @typedef {object} RoomPorts
 * @property {() => number} clock
 * @property {(launch: object) => Promise<object>} roster Authorized session snapshot
 * @property {(launch: object) => Promise<object>} content Reviewed publication with revision
 * @property {{load: (id: string) => Promise<object|null>, save: (room: object, previousRevision: number|null) => Promise<boolean>}} storage Atomic compare-and-set, null for insert, allow same-revision delivery acknowledgement
 * @property {(event: object) => void|Promise<void>} [outcome] Competitive consumer deduplicating by eventId
 * @property {(event: object) => void|Promise<void>} [evidence] Reserved for School-authorized attempts
 */
export const familyEvidence = () => {};
