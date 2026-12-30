/**
 * The sources of what plays, for the register of sources (application/queries/titleSources.mjs
 * has the shape): the kinds of entry that QueryAdapter plays, through the same PlayerKinds, but for
 * `plex`, which names a title (titleSources.mjs). Each keeps
 * its own filters and order inside; a rule of the entry comes after.
 */
import { withArt } from '../../../domain/media/mediaArt.mjs';
import { cardNode, titleNode } from '../../../domain/queries/nodes.mjs';

const KINDS = ['freshvideo', 'immich', 'reviewed-rotation', 'surround-segments'];
const OWN_ORDER = ['reviewed-rotation', 'surround-segments'];
// It leaves out what was watched, or puts it last, by itself.
const GOES_BY = { freshvideo: ['played'] };

function titleOf(item, factsOf) {
  const part = item.segment;
  return titleNode({
    id: item.id,
    title: item.title ?? null,
    type: item.metadata?.type ?? item.type ?? null,
    parentTitle: item.metadata?.parentTitle ?? null,
    art: withArt(item).art,
    facts: factsOf(item),
    ...(part && { of: item.clipSource?.contentId ?? item.contentId, part }),
    play: item,
  });
}

/**
 * @param {Object} deps
 * @param {import('./PlayerKinds.mjs').PlayerKinds} deps.kinds
 * @param {(item: Object) => Object} [deps.factsOf] - what a content limit reads of an item
 */
export function createPlayerSources({ kinds, factsOf = () => ({}) }) {
  const playing = (kind) => ({
    ordered: OWN_ORDER.includes(kind),
    ...(GOES_BY[kind] && { dependsOn: GOES_BY[kind] }),
    async find({ line }, { now }, { read, limit }) {
      const failed = [];
      const fail = (source, id, reason = 'unreachable') => { failed.push({ type: kind, id, source, reason }); };
      const lane = kind === 'immich' ? line.instance ?? kind : kind;
      const { value, reason } = await read(lane, () => kinds.resolve(line, { now, limit, fail }), { whole: true });
      if (reason) fail(lane, null, reason);
      // The items hold addresses, shuffles and places to go on from: they are of this moment.
      return { nodes: (value ?? []).map((item) => titleOf(item, factsOf)), failed, missing: [], until: now };
    },
  });
  return {
    ...Object.fromEntries(KINDS.map((kind) => [kind, playing(kind)])),
    titlecard: {
      ordered: false,
      async find({ id, role, line }, { now }) {
        const slide = kinds.titleCard(line, id);
        return {
          nodes: [cardNode({ id: slide.id, role, content: slide.titlecard, play: slide })], failed: [], missing: [],
          // One picture of several, by chance.
          ...(Array.isArray(line.image) && { until: now }),
        };
      },
    },
  };
}
