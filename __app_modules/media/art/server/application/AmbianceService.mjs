import { isEligible, selectAmbianceArtwork, areAmbianceCompatible } from '../domain/ambiancePolicy.mjs';

const neutral = () => ({ mode: 'neutral', panels: [], matte: null, match: { kind: 'neutral' } });

/** Review gates and matching are independent of the legacy random-art path. */
export class AmbianceService {
  constructor({ catalog, artworkSource, random = Math.random, recencyStore = null, logger = console }) {
    this.catalog = catalog;
    this.artworkSource = artworkSource;
    this.random = random;
    this.history = new Map();
    this.pending = new Map();
    this.recencyStore = recencyStore;
    this.logger = logger;
  }

  async context(profile) {
    const catalog = await this.catalog.load();
    if (!Object.hasOwn(catalog.profiles, profile)) {
      throw Object.assign(new Error('Unknown ambiance profile'), { status: 404 });
    }
    return { catalog, policy: catalog.profiles[profile] };
  }

  async getTracks(profile) {
    const { catalog, policy } = await this.context(profile);
    return { trackIds: Object.entries(catalog.tracks).filter(([, item]) => isEligible(item, profile, policy)).map(([id]) => id) };
  }

  async recentFor(profile, window) {
    let persisted = [];
    try {
      const history = await this.recencyStore?.load();
      const prefix = `${profile}/`;
      persisted = [...(history || [])].filter(([id]) => id.startsWith(prefix))
        .sort((a, b) => String(a[1]).localeCompare(String(b[1]))).map(([id]) => id.slice(prefix.length));
    } catch (err) { this.logger.warn?.('art.ambiance.history_unavailable', { error: err.message }); }
    return [...new Set([...persisted, ...(this.history.get(profile) || [])])].slice(-window);
  }

  async reviewedPool(profile) {
    const { catalog, policy } = await this.context(profile);
    const reviewed = Object.fromEntries(Object.entries(catalog.artworks).filter(([, art]) => isEligible(art, profile, policy, 'artwork')));
    const available = await this.artworkSource.resolveArtworks(Object.keys(reviewed));
    return { catalog, policy, reviewed, available,
      artworks: Object.fromEntries(Object.entries(reviewed).filter(([id]) => Object.hasOwn(available, id))) };
  }

  async featured(profile) {
    const previous = this.pending.get(profile) || Promise.resolve();
    const next = previous.catch(() => {}).then(() => this.featuredNext(profile));
    this.pending.set(profile, next);
    try { return await next; }
    finally { if (this.pending.get(profile) === next) this.pending.delete(profile); }
  }

  async featuredNext(profile) {
    const { policy, reviewed, available, artworks } = await this.reviewedPool(profile);
    const window = Number.isInteger(policy.repeatWindow) ? Math.max(1, Math.min(1000, policy.repeatWindow)) : 50;
    const recent = await this.recentFor(profile, window);
    const candidates = Object.keys(artworks);
    while (candidates.length) {
      const fresh = candidates.filter((id) => !recent.includes(id));
      const pool = fresh.length ? fresh : candidates;
      const index = Math.max(0, Math.min(pool.length - 1, Math.floor(this.random() * pool.length)));
      const id = pool[index];
      candidates.splice(candidates.indexOf(id), 1);
      try {
        const verified = await this.artworkSource.verifyArtwork(available[id], reviewed[id]);
        if (!verified) continue;
        const presented = await this.artworkSource.presentArtwork(verified);
        const nextHistory = [...recent.filter((item) => item !== id), id].slice(-window);
        this.history.set(profile, nextHistory);
        try { await this.recencyStore?.record([`${profile}/${id}`]); }
        catch (err) { this.logger.warn?.('art.ambiance.history_unavailable', { error: err.message }); }
        return { ...presented, match: { artId: id, kind: 'reviewed' } };
      } catch { /* Try another reviewed candidate if decoding or presentation fails. */ }
    }
    return null;
  }

  async canPresent({ profile, trackIds }) {
    const { catalog, policy, reviewed, available, artworks } = await this.reviewedPool(profile);
    if (!Object.keys(artworks).length) return false;
    if (trackIds === null) {
      for (const id of Object.keys(artworks)) {
        try {
          const verified = await this.artworkSource.verifyArtwork(available[id], reviewed[id]);
          if (!verified) continue;
          const presentation = await this.artworkSource.presentArtwork(verified);
          if (presentation?.panels?.length) return true;
        } catch { /* try the next reviewed candidate */ }
      }
      return false;
    }
    if (!Array.isArray(trackIds) || !trackIds.length) return false;
    for (const id of trackIds) {
      const record = catalog.tracks[id];
      const track = record ? { ...record, id } : null;
      if (!isEligible(track, profile, policy)) continue;
      const remaining = { ...artworks };
      while (Object.keys(remaining).length) {
        const selection = selectAmbianceArtwork({ track, artworks: remaining, profileKey: profile, policy, overrides: catalog.pairings, random: this.random });
        if (!selection) break;
        try {
          const verified = await this.artworkSource.verifyArtwork(available[selection.artId], reviewed[selection.artId]);
          if (verified) {
            const presentation = await this.artworkSource.presentArtwork(verified);
            if (presentation?.panels?.length) return true;
          }
        }
        catch { /* try another eligible match */ }
        delete remaining[selection.artId];
      }
    }
    return false;
  }

  async match(request) {
    // Rapid skips can overlap requests. Reserve selections in order so they
    // share the updated history instead of choosing the same fresh work.
    const previous = this.pending.get(request.profile) || Promise.resolve();
    const next = previous.catch(() => {}).then(() => this.matchNext(request));
    this.pending.set(request.profile, next);
    try { return await next; }
    finally { if (this.pending.get(request.profile) === next) this.pending.delete(request.profile); }
  }

  async matchNext({ profile, trackId, recentIds = [] }) {
    const { catalog, policy } = await this.context(profile);
    const track = Object.hasOwn(catalog.tracks, trackId) ? { ...catalog.tracks[trackId], id: trackId } : null;
    if (!isEligible(track, profile, policy)) return neutral();
    const reviewed = Object.fromEntries(Object.entries(catalog.artworks).filter(([, art]) => isEligible(art, profile, policy, 'artwork')));
    const available = await this.artworkSource.resolveArtworks(Object.keys(reviewed));
    const artworks = Object.fromEntries(Object.entries(catalog.artworks).filter(([id]) => Object.hasOwn(available, id)));
    const window = Number.isInteger(policy.repeatWindow) ? Math.max(1, Math.min(1000, policy.repeatWindow)) : 50;
    const recent = [...new Set([...(await this.recentFor(profile, window)), ...recentIds])].slice(-window);
    const options = { track, profileKey: profile, policy, recentIds: recent, overrides: catalog.pairings, random: this.random };
    while (Object.keys(artworks).length) {
      const selection = selectAmbianceArtwork({ ...options, artworks });
      if (!selection) break;
      try {
        const verified = await this.artworkSource.verifyArtwork(available[selection.artId], reviewed[selection.artId]);
        if (!verified) { delete artworks[selection.artId]; continue; }
        let presented = await this.artworkSource.presentArtwork(verified);
        let companion = null;
        if (policy.portraitPairing === true && verified.kind === 'portrait') {
          const portraits = Object.fromEntries(Object.entries(artworks).filter(([id, record]) =>
            id !== selection.artId && available[id].kind === 'portrait' && areAmbianceCompatible(reviewed[selection.artId], record, policy)));
          while (Object.keys(portraits).length) {
            const chosen = selectAmbianceArtwork({ ...options, artworks: portraits });
            if (!chosen) break;
            try {
              const other = await this.artworkSource.verifyArtwork(available[chosen.artId], reviewed[chosen.artId]);
              if (other) {
                presented = await this.artworkSource.presentArtwork(verified, other);
                companion = chosen;
                break;
              }
            } catch { /* Keep the valid primary when a companion cannot decode. */ }
            delete portraits[chosen.artId];
          }
        }
        const ids = companion ? [selection.artId, companion.artId] : [selection.artId];
        this.history.set(profile, [...recent.filter((id) => !ids.includes(id)), ...ids].slice(-window));
        try { await this.recencyStore?.record(ids.map((id) => `${profile}/${id}`)); }
        catch (err) { this.logger.warn?.('art.ambiance.history_unavailable', { error: err.message }); }
        return { ...presented, match: { ...selection, ...(companion ? { companion } : {}) } };
      } catch {
        // Invalid image bytes must not strand a song on a broken panel.
        delete artworks[selection.artId];
      }
    }
    return neutral();
  }
}
