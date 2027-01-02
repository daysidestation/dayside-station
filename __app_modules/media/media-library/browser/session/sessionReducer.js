import { createIdleSessionSnapshot } from '@shared-contracts/media/shapes.mjs';
import { asOpened } from '@shared-contracts/media/openedTitle.mjs';

const PLAYER_STATE_MAP = {
  idle: 'idle',
  stopped: 'idle',
  loading: 'loading',
  ready: 'ready',
  loaded: 'ready',
  playing: 'playing',
  paused: 'paused',
  buffering: 'buffering',
  stalled: 'stalled',
  ended: 'ended',
  error: 'error',
};

function touch(snapshot, patch) {
  return {
    ...snapshot,
    ...patch,
    meta: {
      ...snapshot.meta,
      ...(patch.meta || {}),
      updatedAt: nextUpdatedAt(snapshot.meta?.updatedAt),
    },
  };
}

// ISO strings only have ms resolution — when reductions happen faster than
// 1ms apart, two `new Date().toISOString()` calls can return the same value.
// Ensure strictly increasing timestamps by bumping 1ms when we'd otherwise
// collide with the previous value.
function nextUpdatedAt(prev) {
  const nowMs = Date.now();
  const prevMs = prev ? Date.parse(prev) : NaN;
  const ms = Number.isFinite(prevMs) && prevMs >= nowMs ? prevMs + 1 : nowMs;
  return new Date(ms).toISOString();
}

function sameOwnFields(value, patch) {
  return Object.entries(patch).every(([key, next]) => value?.[key] === next);
}

export function reduce(snapshot, action) {
  switch (action.type) {
    case 'LOAD_ITEM':
      return touch(snapshot, {
        state: 'loading',
        currentItem: action.item,
        position: 0,
      });

    case 'PLAYER_STATE': {
      const mapped = PLAYER_STATE_MAP[action.playerState] ?? snapshot.state;
      return touch(snapshot, { state: mapped });
    }

    case 'PLAYER_OBSERVATION': {
      if (!snapshot.currentItem || snapshot.currentItem.contentId !== action.contentId) return snapshot;
      const itemPatch = action.itemPatch ?? {};
      const mappedState = action.playerState == null
        ? snapshot.state
        : (PLAYER_STATE_MAP[action.playerState] ?? snapshot.state);
      const itemChanged = !sameOwnFields(snapshot.currentItem, itemPatch);
      const stateChanged = mappedState !== snapshot.state;
      if (!itemChanged && !stateChanged) return snapshot;

      const currentItem = itemChanged ? { ...snapshot.currentItem, ...itemPatch } : snapshot.currentItem;
      const queueIndex = snapshot.queue.currentIndex;
      const queueEntry = queueIndex >= 0 ? snapshot.queue.items[queueIndex] : null;
      let queue = snapshot.queue;
      if (itemChanged && queueEntry?.contentId === action.contentId && !sameOwnFields(queueEntry, itemPatch)) {
        const items = [...snapshot.queue.items];
        items[queueIndex] = { ...queueEntry, ...itemPatch };
        queue = { ...snapshot.queue, items };
      }
      return touch(snapshot, { state: mappedState, currentItem, queue });
    }

    // The title that plays was opened: from now on it is that part, here and in the queue. The same visit goes on.
    case 'TITLE_OPENED': {
      if (snapshot.currentItem?.contentId !== action.contentId) return snapshot;
      const currentItem = asOpened(snapshot.currentItem, action.part);
      if (currentItem === snapshot.currentItem) return snapshot;
      const at = snapshot.queue.currentIndex;
      const items = snapshot.queue.items.map((item, index) => (index === at && item.contentId === action.contentId ? asOpened(item, action.part) : item));
      return touch(snapshot, { currentItem, queue: { ...snapshot.queue, items } });
    }

    // The name of what was queued by its id alone, everywhere it stands. Without `info` it could not be read.
    case 'NAME_ITEM': {
      const { title, thumbnail, duration } = action.info ?? {};
      const named = (item) => (item?.naming && item.contentId === action.contentId ? {
        ...item, naming: false, title: title ?? item.title, thumbnail: item.thumbnail ?? thumbnail ?? null, duration: item.duration ?? duration ?? null,
      } : item);
      const currentItem = named(snapshot.currentItem);
      const items = snapshot.queue.items.map(named);
      if (currentItem === snapshot.currentItem && items.every((item, at) => item === snapshot.queue.items[at])) return snapshot;
      return touch(snapshot, { currentItem, queue: { ...snapshot.queue, items } });
    }

    case 'UPDATE_POSITION':
      return touch(snapshot, { position: action.position });

    case 'ITEM_ENDED':
      return touch(snapshot, { state: 'ended' });

    case 'ITEM_ERROR':
      return touch(snapshot, {
        state: 'error',
        meta: { lastError: { message: action.error, code: action.code } },
      });

    case 'SET_CONFIG':
      return touch(snapshot, {
        config: { ...snapshot.config, ...action.patch },
      });

    case 'SET_ORIGIN':
      return touch(snapshot, { meta: { origin: action.origin ?? null } });

    case 'REPLACE_QUEUE':
      return touch(snapshot, { queue: action.queue });

    case 'SET_CURRENT_ITEM':
      return touch(snapshot, { currentItem: action.item, position: 0, state: 'loading' });

    case 'ADOPT_SNAPSHOT':
      // The adopted state becomes ours: keep THIS session's owner identity
      // (§9.2 — meta.ownerId is the owning surface, not the source's).
      return touch(action.snapshot, {
        meta: { ownerId: snapshot.meta?.ownerId ?? action.snapshot.meta?.ownerId },
      });

    case 'STOP': {
      // Stop ends playback without destroying the queue (state table:
      // 'ready' = queue has items, no current; 'idle' = nothing at all).
      const hasItems = snapshot.queue.items.length > 0;
      return touch(snapshot, {
        state: hasItems ? 'ready' : 'idle',
        currentItem: null,
        position: 0,
        queue: { ...snapshot.queue, currentIndex: -1 },
      });
    }

    case 'RESET': {
      const fresh = createIdleSessionSnapshot({
        sessionId: action.newSessionId ?? snapshot.sessionId,
        ownerId: snapshot.meta.ownerId,
      });
      return fresh;
    }

    default:
      return snapshot;
  }
}
