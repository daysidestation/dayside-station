import { canPublish } from './PublishLesson.mjs';

const ASSET_ID = /^[a-f0-9]{40}$/;
const ASSET_SRC = /^\/api\/v1\/learning\/images\/(?:voice\/)?([a-f0-9]{40})$/;

/**
 * Who may read a stored image or recording.
 *
 * An asset is private unless its ID is on one of two explicit lists: `released`
 * (written when a lesson is published) or `legacyPublic` (IDs an operator has
 * proven were public before release records existed). A missing record therefore
 * never makes an asset public. An unreadable record throws, so nothing is served.
 *
 * @param {object} ports
 * @param {{load:(id:string)=>Promise<*>, mark:(id:string)=>Promise<void>}} ports.released
 * @param {{load:(id:string)=>Promise<*>}} ports.legacyPublic
 * @param {{load:(id:string)=>Promise<*>, mark:(id:string)=>Promise<void>}} ports.privateAssets
 */
export function createAssetVisibility({ released, legacyPublic, privateAssets }) {
  return {
    /** Record that a new asset is private. Call it before the bytes are stored. */
    reserve: (id) => privateAssets.mark(id),

    /** Make every asset of a publication readable by the audience screen. */
    async release(publication) {
      for (const beat of publication.beats)
        for (const src of [beat.narration, beat.with?.src]) {
          const id = ASSET_SRC.exec(src)?.[1];
          if (id) await released.mark(id);
        }
    },

    /**
     * @returns {Promise<'public'|'private'|null>} null when this actor may not read it.
     */
    async visibility({ id, use, draft, actor, canReadDraftAsset }) {
      if (!ASSET_ID.test(id ?? '')) return null;
      if (await released.load(id)) return 'public';
      if ((await legacyPublic.load(id)) && !(await privateAssets.load(id))) return 'public';
      if (canPublish(actor)) return 'private';
      if (!actor?.id || actor.foreign || !draft) return null;
      const src = '/api/v1/learning/images/' + (use === 'voice' ? 'voice/' : '') + id;
      return (await canReadDraftAsset(draft, actor, use, src)) ? 'private' : null;
    },
  };
}
