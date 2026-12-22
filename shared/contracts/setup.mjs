import { isStoredUsername } from './householdRoster.mjs';

/**
 * @typedef {'keep' | 'replace'} SetupDecision
 * @typedef {{revision: string, decisions?: Record<string, SetupDecision> | null}} SetupPreviewRequest
 * @typedef {SetupPreviewRequest & {previewId: string, idempotencyKey: string}} SetupApplyRequest
 * @typedef {{field: string, code: string, message: string}} SetupPreviewIssue
 * @typedef {object} SetupPreviewFile
 * @property {string} path
 * @property {'create' | 'edit' | 'unchanged' | 'keep' | 'replace' | 'conflict'} action
 * @property {string} diff
 * @property {boolean} restartRequired
 * @property {SetupDecision[]} [choices]
 * @property {{groupId: string, learners: string[]}} [learnerSelection]
 * @typedef {object} SetupPreviewResponse
 * @property {string} revision
 * @property {string} previewId
 * @property {SetupPreviewFile[]} files
 * @property {SetupPreviewIssue[]} issues
 * @property {boolean} restartRequired
 * @typedef {object} SetupApplyResponse
 * @property {string} generation
 * @property {string[]} written
 * @property {string[]} unchanged
 * @property {boolean} restartRequired
 */

/**
 * Portable draft: {install, roster, groups, answers}. Only groups[].members
 * describes group membership. Authority is a reviewed grant on the person.
 * A client presents the server's effective answers and sends versioned edits.
 */
export const SETUP_KINDS = Object.freeze([
  'yes-no', 'choice', 'text', 'person', 'people', 'people-values', 'group', 'content', 'inventory',
]);
export const SETUP_PATH = '/api/v1/admin/setup';
export const SETUP_DECISIONS = Object.freeze(['keep', 'replace']);
export const SETUP_ROLES = Object.freeze(['owner', 'admin', 'member', 'guest']);

export function isSetupUsername(value) {
  return isStoredUsername(value) && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(value);
}
