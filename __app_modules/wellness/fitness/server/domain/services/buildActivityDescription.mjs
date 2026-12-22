/**
 * buildActivityDescription
 *
 * Pure domain policy that builds an activity name and description from a
 * DaysideStation fitness session. Provider-agnostic in shape: the caller
 * passes the current activity (`{ name, description }`) so the same logic
 * serves any fitness activity provider; Strava is merely the current consumer.
 *
 * Title:       primary episode (warmup-aware) → "Show — Episode"
 * Description: voice memos, then all episodes chronologically
 *              (warmups annotated), then music tracks one-per-line
 *
 * @module domains/fitness/services/buildActivityDescription
 */

import { discarded } from './reconcileMemoEvents.mjs';
import { selectPrimaryMedia, buildWarmupChecker } from "./selectPrimaryMedia.mjs";

// The consuming activity platform (Strava) caps the description field at 700
// characters; descriptions are truncated to fit.
const STRAVA_DESC_LIMIT = 700;

/**
 * Build an activity enrichment payload from a session.
 *
 * @param {Object} session - Parsed session YAML data
 * @param {Object} [currentActivity] - Current provider activity (for skip logic)
 * @param {Object} [warmupConfig] - { warmup_labels, warmup_description_tags, warmup_title_patterns }
 * @param {Object} [options]
 * @param {{startMs: number, endMs: number}|null} [options.window] - the activity's own
 *   span. When given, only what happened during it is described (see withinActivityWindow).
 * @returns {{ name: string|null, description: string|null }|null}
 *   null if nothing to enrich
 */
export function buildActivityDescription(session, currentActivity = {}, warmupConfig = null, { window = null } = {}) {
  const events = withinActivityWindow(session?.timeline?.events || [], window);

  // Extract media events — separate episodes from music tracks
  const mediaEvents = events.filter(e => e?.type === 'media');
  const musicTracks = mediaEvents.filter(e => e?.data?.artist || e?.data?.contentType === 'track');
  const episodeEvents = mediaEvents.filter(e => !e?.data?.artist && e?.data?.contentType !== 'track');

  // Primary episode — warmup-aware selection
  const primaryEvent = selectPrimaryMedia(episodeEvents, warmupConfig);
  const primaryData = primaryEvent?.data || null;

  // Extract voice memos
  const voiceMemos = events
    .filter(e => {
      if (e?.type !== 'voice_memo' || !e.data?.transcript || e.data.reviewPending || e.data.reviewReason) return false;
      return !discarded(session.metadata?.memoDecisions?.[e.data.memoId]);
    })
    .map(e => e.data);

  // Extract strava_notes (manually entered on Strava, pulled back). Filtered
  // through extractUserNotes so a session whose notes hold our own echoed
  // description never re-embeds it.
  const stravaNotes = extractUserNotes(session?.strava_notes?.text);

  // Nothing to enrich
  if (!primaryData && voiceMemos.length === 0 && musicTracks.length === 0 && !stravaNotes) {
    return null;
  }

  // Build title from primary episode
  let name = null;
  if (primaryData) {
    const show = primaryData.grandparentTitle || primaryData.showTitle || null;
    const episode = primaryData.title || null;

    if (show && episode) {
      name = `${show}\u2014${episode}`;
    } else if (show) {
      name = show;
    } else if (episode) {
      name = episode;
    }
  }

  // Skip title if already enriched with a DaysideStation-style name
  if (name && currentActivity.name && currentActivity.name.includes('\u2014')) {
    name = null;
  }

  // Skip description if already set
  if (currentActivity.description && currentActivity.description.trim()) {
    return name ? { name, description: null } : null;
  }

  // Build description
  const parts = [];

  // Voice memos first
  if (voiceMemos.length > 0) {
    const memoTexts = voiceMemos
      .map(m => `\uD83C\uDF99\uFE0F "${m.transcript.trim()}"`)
      .join('\n\n');
    parts.push(memoTexts);
  }

  // Strava notes (pulled from manually-entered Strava descriptions)
  if (stravaNotes) {
    parts.push(`\uD83D\uDCDD "${stravaNotes.trim()}"`);
  }

  // All episodes chronologically (earliest first)
  const sortedEpisodes = [...episodeEvents].sort((a, b) => {
    const aStart = a.data?.start ?? a.timestamp ?? 0;
    const bStart = b.data?.start ?? b.timestamp ?? 0;
    return aStart - bStart;
  });

  // Reuse the same warmup checker from selectPrimaryMedia for annotation
  const isWarmupEpisode = buildWarmupChecker(warmupConfig);

  const episodeParts = [];
  for (const ep of sortedEpisodes) {
    const label = _formatMediaLabel(ep.data);
    if (!label) continue;
    const warmupTag = isWarmupEpisode(ep) ? ' (warmup)' : '';
    const desc = ep.data?.description ? _flattenText(ep.data.description) : null;
    episodeParts.push(desc
      ? `\uD83D\uDDA5\uFE0F ${label}${warmupTag}\n${desc}`
      : `\uD83D\uDDA5\uFE0F ${label}${warmupTag}`
    );
  }
  if (episodeParts.length) parts.push(episodeParts.join('\n\n'));

  // Music tracks one per line
  const trackLines = musicTracks
    .map(e => {
      const { title, artist } = e.data;
      if (!title && !artist) return null;
      const line = artist ? `${artist} \u2014 ${title}` : title;
      return `\uD83C\uDFB5 ${line}`;
    })
    .filter(Boolean);
  if (trackLines.length > 0) {
    parts.push(trackLines.join('\n'));
  }

  let description = parts.length > 0 ? parts.join('\n\n') : null;

  // Truncate for Strava limit
  if (description && description.length > STRAVA_DESC_LIMIT) {
    description = _truncateDescription(parts, episodeParts, trackLines, STRAVA_DESC_LIMIT);
  }

  if (!name && !description) {
    return null;
  }

  return { name, description };
}

// An item counts toward an activity when at least this much of it played
// inside the activity, or at least half of it did (a short song wholly inside).
const MIN_WINDOW_OVERLAP_MS = 60 * 1000;
// A memo is often recorded just after the workout ends.
const MEMO_GRACE_MS = 10 * 60 * 1000;

/**
 * Keep only the events that belong to ONE person's activity.
 *
 * A household session can outlast any one participant: the kids carry on
 * after a parent has stopped their watch. Described whole, the parent's
 * activity was titled after a kids' video that started 48 s before their
 * watch stopped and ran another hour (2026-12-08). With the activity's own
 * span, media must have played inside it (MIN_WINDOW_OVERLAP_MS, or half of
 * the item), and a kept item is clipped to the span so ranking weighs only
 * the part this person was there for; its per-item rings no longer apply to
 * the clipped part and are dropped (ranking then falls back to time).
 * Voice memos count from the start to MEMO_GRACE_MS after the end.
 * Without a window, events pass through unchanged.
 */
export function withinActivityWindow(events, window) {
  const startMs = window?.startMs;
  const endMs = window?.endMs;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return events;
  const out = [];
  for (const event of events) {
    if (event?.type === 'voice_memo') {
      const at = event.timestamp;
      if (!Number.isFinite(at) || (at >= startMs && at <= endMs + MEMO_GRACE_MS)) out.push(event);
      continue;
    }
    if (event?.type !== 'media') { out.push(event); continue; }
    const data = event.data || {};
    const itemStart = Number.isFinite(data.start) ? data.start : event.timestamp;
    const itemEnd = Number.isFinite(data.end) ? data.end
      : (Number.isFinite(itemStart) && Number.isFinite(data.durationSeconds) ? itemStart + data.durationSeconds * 1000 : itemStart);
    if (!Number.isFinite(itemStart)) { out.push(event); continue; }
    // A span that is missing or runs backwards (some recorded media events end
    // before they start) says nothing about how long it played: such an item
    // belongs to the activity when it started inside it.
    if (!(itemEnd > itemStart)) {
      if (itemStart >= startMs && itemStart <= endMs) out.push(event);
      continue;
    }
    const overlap = Math.min(itemEnd, endMs) - Math.max(itemStart, startMs);
    const span = Math.max(0, itemEnd - itemStart);
    if (overlap <= 0 || (overlap < MIN_WINDOW_OVERLAP_MS && overlap < span / 2)) continue;
    if (itemStart >= startMs && itemEnd <= endMs) { out.push(event); continue; }
    const { rings: _rings, ...rest } = data;
    out.push({ ...event, data: { ...rest, start: Math.max(itemStart, startMs), end: Math.min(itemEnd, endMs) } });
  }
  return out;
}

// The exact openings of the blocks this module writes. Quoted blocks
// (🎙️ memo, 📝 notes) wrap free text that may itself contain blank lines;
// media blocks (🖥️ episode, 🎵 track) are a marker, a space, then a label.
const QUOTED_BLOCK = /^(🎙️?|📝) "/;
const MEDIA_BLOCK = /^(🖥️?|🎵) \S/;
const NOTES_BLOCK = /^📝 "([\s\S]*)"$/;

/**
 * Split a description into the blocks it was built from. Blocks are separated
 * by blank lines, but a quoted block runs until its closing quote — a memo or
 * a typed note can have paragraphs of its own.
 */
function _splitBlocks(text) {
  const blocks = [];
  for (const chunk of text.split(/\n\s*\n/).map(c => c.trim()).filter(Boolean)) {
    const open = blocks.at(-1);
    if (open && QUOTED_BLOCK.test(open) && !open.endsWith('"')) {
      blocks[blocks.length - 1] = `${open}\n\n${chunk}`;
    } else {
      blocks.push(chunk);
    }
  }
  return blocks;
}

/**
 * Recover the text a person typed on the provider from an activity
 * description, discarding every block we generated ourselves.
 *
 * 🎙️ and media blocks are ours and are dropped. A 📝 block is unwrapped, not
 * dropped: it holds notes we pulled earlier, and when the session has since
 * lost its copy (a merge, a dropped participant) the block on the provider is
 * the only one left. An echo of our own description unwraps to nothing, since
 * its inside is only our blocks. Anything else is what a person wrote, whether
 * they replaced our description or appended to it.
 *
 * Trade-off, deliberate: typed text that itself begins "🎵 " or "🖥️ " is
 * indistinguishable from a media line and is dropped.
 *
 * Without this, reconciliation pulled our own description back as notes and
 * the next push nested it inside a 📝 block (2026-09-25: 91 echoed notes and
 * 38 doubled activities in the prior 90 days; 3 genuine notes).
 *
 * @param {string|null|undefined} description
 * @returns {string|null} The typed text, or null when there is none
 */
export function extractUserNotes(description) {
  if (typeof description !== 'string') return null;
  const typed = [];
  for (const block of _splitBlocks(description)) {
    const wrapped = block.match(NOTES_BLOCK);
    if (wrapped) {
      const inner = extractUserNotes(wrapped[1]);
      if (inner) typed.push(inner);
    } else if (!QUOTED_BLOCK.test(block) && !MEDIA_BLOCK.test(block)) {
      typed.push(block);
    }
  }
  return typed.length ? typed.join('\n\n') : null;
}

/**
 * Truncate description to fit Strava limit.
 * Priority: keep voice memos + episode titles, drop music tracks first, then episode descriptions.
 */
function _truncateDescription(parts, episodeParts, trackLines, limit) {
  // Try without music tracks
  const withoutMusic = parts.filter(p => !trackLines.some(t => p.includes(t)));
  let desc = withoutMusic.length > 0 ? withoutMusic.join('\n\n') : '';
  if (trackLines.length > 0 && desc.length < limit) {
    // Add back as many tracks as fit
    const remaining = limit - desc.length - 2; // -2 for \n\n separator
    if (remaining > 0) {
      let musicBlock = '';
      for (const line of trackLines) {
        const next = musicBlock ? musicBlock + '\n' + line : line;
        if (next.length > remaining) break;
        musicBlock = next;
      }
      if (musicBlock) desc = desc + '\n\n' + musicBlock;
    }
  }
  if (desc.length <= limit) return desc;

  // Still over — trim episode descriptions to titles only
  const trimmedEpisodes = episodeParts.map(ep => ep.split('\n')[0]); // first line only
  const nonEpisodeParts = parts.filter(p => !episodeParts.some(ep => p.includes(ep)) && !trackLines.some(t => p.includes(t)));
  desc = [...nonEpisodeParts, trimmedEpisodes.join('\n\n')].filter(Boolean).join('\n\n');
  return desc.slice(0, limit);
}

/**
 * Collapse whitespace in a description to single spaces.
 */
function _flattenText(text) {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Format: "Show — Episode" or just show/episode.
 */
function _formatMediaLabel(media) {
  const show = media.grandparentTitle || media.showTitle || null;
  const episode = media.title || null;

  if (show && episode) return `${show} \u2014 ${episode}`;
  if (show) return show;
  if (episode) return episode;
  return null;
}

export default buildActivityDescription;
