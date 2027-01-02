import { listLaunchOf, withQueuedPlayContext } from '../domain/services/queuedPlayContext.mjs';

/**
 * Applies optional surround semantics to a resolved queue before HTTP projection,
 * and says on each item of a household list's queue that it was queued from it.
 */
export class QueuePresentationService {
  constructor({ surroundStore = null, surroundPlanner = null, enforceOrder = true, logger = console } = {}) {
    this.store = surroundStore;
    this.planner = surroundPlanner;
    this.enforceOrder = enforceOrder;
    this.logger = logger?.child?.({ app: 'surround', module: 'queue-router' }) ?? logger;
  }

  /**
   * @param {Object} args
   * @param {string|null} [args.startId] - an ordered work's start item (QueueService);
   *   the answer's `startIndex` is that item's place in the prepared items. With a
   *   `limit` the window starts there, so `?limit=1` names the part to play.
   * @returns {{ items: Array, totalDuration: number, offset: number, startIndex?: number,
   *   whole?: { count: number, totalDuration: number, startsByChance: boolean, pictured: Object|null } }}
   *   `offset`: the first answered item's place (from 0) in the whole ordered queue; `whole`, with a `limit`: how
   *   many the whole queue holds, how long it is, whether chance picked what it
   *   starts with, and the first item of it that has a picture
   */
  prepare({ containerId, items, limit = null, startId = null, progressiveClips = false }) {
    const plan = this.planner?.({
      surroundStore: this.store,
      containerId,
      items,
      enforceOrder: this.enforceOrder,
      logger: this.logger,
    }) ?? null;
    const ordered = plan ? plan.items : items;
    const startAt = startId ? ordered.findIndex((item) => item?.id === startId) : -1;
    const from = limit && startAt > 0 ? startAt : 0;
    const selected = limit ? ordered.slice(from, from + limit) : ordered;
    const launch = listLaunchOf(containerId);
    const recordings = new Map();
    const first = limit ? 0 : Math.max(0, startAt);
    const prepared = selected.map((entry) => withQueuedPlayContext(entry, launch)).map((item, index) => {
      try {
        const part = plan?.surroundFor.get(item.id) ?? null;
        // A clip (a surround-segments query item, `<contentId>#<n>`) names the
        // recording it was cut from in `contentId`; the sidecar is the
        // recording's, so that is the id to look up.
        const recordingId = item.contentId ?? item.id;
        // A segmented Plex query uses the recording's own sidecar. Container
        // plans and non-clip queues keep their existing per-item semantics.
        const compact = progressiveClips && selected.length >= 32 && !part && item.segment
          && /^plex:\d+$/.test(recordingId) && item.id?.startsWith(recordingId + '#');
        const surround = compact && recordings.has(recordingId)
          ? recordings.get(recordingId)
          : part?.payload ?? (plan?.refused ? null : this.store?.lookup(recordingId, item.title, item));
        if (compact) recordings.set(recordingId, surround);
        if (!surround) return item;
        const result = { ...item, surround };
        if (part) Object.assign(result, { surroundPart: part.part, resumePosition: null, resume: false });
        else if (recordingId !== item.id) {
          // The rail's segments are stamped with the recording's id, never the
          // clip's, so point the frame at the recording's slot on it.
          const slot = (surround.timeline?.parts ?? []).findIndex((p) => String(p?.contentId) === String(recordingId));
          if (slot >= 0) result.surroundPart = slot;
        }
        if (compact && index !== first && index !== first + 1) {
          const { title, year } = surround.piece ?? {};
          result.surround = { clipRecording: recordingId, piece: { title, year } };
        }
        this.logger?.debug?.('surround.attach', {
          contentId: item.id,
          ...(recordingId !== item.id ? { recordingId } : {}),
          surroundId: surround.id,
          path: 'queue',
          ...(part ? { containerId, part: part.part } : {}),
        });
        return result;
      } catch (error) {
        this.logger?.warn?.('surround.attach.failed', { contentId: item.id, error: error?.message });
        return item;
      }
    });
    return {
      items: prepared,
      totalDuration: prepared.reduce((sum, item) => sum + (item.duration || 0), 0),
      offset: from,
      ...(limit ? { whole: {
        count: ordered.length,
        totalDuration: ordered.reduce((sum, item) => sum + (item.duration || 0), 0),
        startsByChance: ordered[from]?.byChance === true,
        pictured: ordered.find((item) => item.thumbnail) ?? null,
      } } : {}),
      ...(startAt >= 0 ? { startIndex: startAt - from } : {}),
    };
  }
}

export default QueuePresentationService;
