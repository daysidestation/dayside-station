/**
 * The stage: what a phone running a live event puts on this tablet (the `stage`
 * command). Pure parts: routes, words and times. The rules live in
 * StageProvider.jsx; the reference is `__docs/reference/piano/README.md`,
 * "The stage command".
 */
import { resolveProfile } from '../pianoUser.js';
import { STAGE_PERSON_ACTIONS } from '@shared-contracts/media/commands.mjs';
import { isSheetMusicContentId, sheetMusicViewPath } from '../pianoContentOpen.js';

/** The server waits 5 s for an answer; the tablet gives its own before that. */
export const STAGE_ACK_MS = 3800;
/** How long after the last stage command the stage still holds the screen and the shell's own prompts. */
export const STAGE_HOLD_MS = 3 * 60 * 60_000;
/** How often an outstanding approval on a parent's phone is asked about. */
export const APPROVAL_POLL_MS = 3000;
/** An approval request that names no end is forgotten after this. */
export const APPROVAL_TTL_MS = 10 * 60_000;

export const REST_VIEW = Object.freeze({ seq: 0, action: 'rest', title: null, image: null });

export const REFUSALS = Object.freeze({
  SCORE_NOT_LOADED: { ok: false, code: 'SCORE_NOT_LOADED', error: 'The music could not be loaded. Tap Open music again.' },
  UNKNOWN_USER: { ok: false, code: 'UNKNOWN_USER', error: 'That person has no profile on the piano.' },
  UNSUPPORTED_CONTENT: { ok: false, code: 'UNSUPPORTED_CONTENT', error: 'The piano cannot open that piece.' },
  SPEAKER_OFF: { ok: false, code: 'SPEAKER_OFF', error: 'The piano speaker is not connected. Turn it on, then tap the song again.' },
  LATE: { ok: false, code: 'STAGE_NOT_APPLIED', error: 'The piano did not show it in time. Tap it again.' },
  REPLACED: { ok: false, code: 'STAGE_NOT_APPLIED', error: 'A newer tap took its place.' },
});

export const PHONE_ASKED = 'Approve it on your phone, then tap the song again.';
export const PHONE_ASKING = 'The piano is asking your phone. Approve it there, then tap the song again.';
export const PHONE_BUSY = 'Your phone was asked for something else a moment ago. Tap the song again in a few seconds.';
export const PHONE_NOT_ASKED = 'Your phone could not be asked. Open Karaoke on the piano and use the parent code.';

export const stagePath = (basePath) => `${basePath.replace(/\/$/, '')}/stage`;

export const isStagePath = (pathname, basePath) => pathname.replace(/\/$/, '') === stagePath(basePath);

/** The id a stage command gave the score now on screen; null on any other page, a score opened by hand included. */
export function stageScoreId({ pathname, search }, basePath) {
  if (!pathname.startsWith(`${basePath.replace(/\/$/, '')}/sheetmusic/view/`)) return null;
  return new URLSearchParams(search || '').get('stage');
}

const STORE_KEY = 'piano.stage';

/** What a reload keeps: when the last command came, and the show's title and background. Never what was on stage. */
export function readShow(store = globalThis.sessionStorage) {
  try {
    const { at, title, image } = JSON.parse(store.getItem(STORE_KEY)) ?? {};
    return { at: Number.isFinite(at) ? at : 0, title: typeof title === 'string' ? title : null, image: typeof image === 'string' ? image : null };
  } catch { return { at: 0, title: null, image: null }; }
}
export function writeShow(show, store = globalThis.sessionStorage) {
  try { store.setItem(STORE_KEY, JSON.stringify(show)); } catch { /* a blocked store only loses it on a reload */ }
}

/** A score's id says when it was sent, so reloading its page can never extend the show. */
export const newScoreId = (seq, at = Date.now()) => `${at.toString(36)}-${seq}`;
export function scoreSentAt(id) {
  const at = Number.parseInt(String(id).split('-')[0], 36);
  return Number.isFinite(at) ? at : 0;
}

/** When the hold of a command sent `at` ends; 0 when it already has. */
export const holdEnd = (at, holdMs, now = Date.now()) => {
  const until = Math.min(at, now) + holdMs;
  return until > now ? until : 0;
};

/** A score in Perform. The id makes every command its own page, so the same score sent twice starts over. */
export const stageScorePath = (basePath, contentId, id) => `${sheetMusicViewPath(basePath, contentId)}?${new URLSearchParams({ play: 'perform', stage: id })}`;

export const stageNameOf = (profile) => profile?.group_label || profile?.name || '';

/** Why this command cannot run now; null when it can; 'wait' until the household's people are loaded. */
export function refusalFor(params, { users, speakerConnected }) {
  if (params.action === 'score' && !isSheetMusicContentId(params.contentId)) return REFUSALS.UNSUPPORTED_CONTENT;
  if (STAGE_PERSON_ACTIONS.includes(params.action)) {
    if (!users.length) return 'wait';
    if (!resolveProfile(users, params.userId)) return REFUSALS.UNKNOWN_USER;
  }
  if (params.action === 'karaoke' && !speakerConnected) return REFUSALS.SPEAKER_OFF;
  return null;
}

/** Only a score and a song are played as somebody; a card names a person and leaves the profile alone. */
export const selectsUser = (action) => action === 'score' || action === 'karaoke';
