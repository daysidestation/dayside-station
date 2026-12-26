import { HttpClient } from "#system/services/HttpClient.mjs";
import { FreshVideoAdapter } from "../adapters/providers/freshvideo/FreshVideoAdapter.mjs";
import { StreamAdapter } from "../../../../../__capabilities/playback/server/adapters/stream/StreamAdapter.mjs";
import { YouTubeContentSource } from "#adapters/content/media/youtube/YouTubeContentSource.mjs";
import { YouTubeAdapter } from "#adapters/content/media/youtube/YouTubeAdapter.mjs";
import { YouTubeYtDlpLookup } from "#adapters/content/media/youtube/YouTubeYtDlpLookup.mjs";
import { PlexLiveTvLineup } from "#adapters/content/media/plex-live/PlexLiveTvLineup.mjs";
import { PlexLiveTvContentSource } from "#adapters/content/media/plex-live/PlexLiveTvContentSource.mjs";
import { IframeStreamResolver } from "../../../../../__capabilities/playback/server/adapters/stream/resolvers/IframeStreamResolver.mjs";
import { ScrapeStreamResolver } from "../../../../../__capabilities/playback/server/adapters/stream/resolvers/ScrapeStreamResolver.mjs";
import { YtDlpStreamResolver } from "../../../../../__capabilities/playback/server/adapters/stream/resolvers/YtDlpStreamResolver.mjs";
import { StreamProfile } from "../../../../../__capabilities/content-catalog/server/domain/value-objects/StreamProfile.mjs";
import { YtDlpAdapter } from "../adapters/YtDlpAdapter.mjs";
import { publicProxy } from "#system/http/publicProxy.mjs";
import { videoStill } from "../adapters/VideoStill.mjs";
import { openPublicUrl } from "#system/http/publicUrl.mjs";
import { allowedWebHosts } from "../../../../../__capabilities/content-catalog/server/composition/webHosts.mjs";
import { WebMediaLookup } from "../../../../../__capabilities/playback/server/adapters/stream/WebMediaLookup.mjs";
import { WebMediaContentSource } from "../../../../../__capabilities/playback/server/adapters/stream/WebMediaContentSource.mjs";
import freshvideoManifest from "../adapters/providers/freshvideo/manifest.mjs";
import streamManifest from "../../../../../__capabilities/playback/server/adapters/stream/manifest.mjs";

export function registerFreshVideoProvider({ registry, config, mediaProgressMemory }) {
if (config.mediaBasePath) {
    const fileAdapter = registry.get('files');
    if (fileAdapter) {
      registry.register(
        new FreshVideoAdapter({ fileAdapter, mediaProgressMemory }),
        { category: freshvideoManifest.capability, provider: freshvideoManifest.provider }
      );
    }
  }
}
export function registerOnlineVideoProviders({ registry, deps }) {
{
    const logger = deps.logger || console;
    const configService = deps.configService || null;
    const rawProfiles = configService?.getStreamingProfiles?.() || [];
    const profiles = [];
    for (const raw of rawProfiles) {
      try { profiles.push(new StreamProfile(raw)); }
      catch (e) { logger.warn?.('stream.profile.invalid', { name: raw?.name, error: e.message }); }
    }
    const ytDlpAdapter = new YtDlpAdapter({ logger });
    const resolvers = [
      new ScrapeStreamResolver({ logger }),
      new YtDlpStreamResolver({ ytDlpAdapter, logger }),
      new IframeStreamResolver(),
    ];
    const streamAdapter = new StreamAdapter({ resolvers, profiles, fallbackStrategy: 'ytdlp', logger });
    registry.register(
      streamAdapter,
      { category: streamManifest.capability, provider: streamManifest.provider }
    );

    // `url:<address>`: any web address. The page is read, and what it plays is looked up again each time.
    const allowHosts = allowedWebHosts(configService);
    // yt-dlp and ffmpeg follow links by themselves, so each connection they make is checked on its way out.
    const proxy = publicProxy({ allowHosts });
    registry.register(new WebMediaContentSource({
      lookup: new WebMediaLookup({
        open: (url, options) => openPublicUrl(url, { ...options, allowHosts }),
        probe: async (url, { anySite, signal }) => ytDlpAdapter.describePlayable(url, { anySite, signal, proxy: await proxy() }),
        frame: async (url) => videoStill(url, { proxy: await proxy() }),
        logger: logger.child?.({ module: 'web-media' }) || logger,
      }),
    }), { category: 'media', provider: 'url' });

    // Register `youtube:<videoId>` content source — routing-safe published
    // identity for YouTube. Cascades Piped → stream (yt-dlp) → iframe embed.
    const pipedHost = configService?.resolveServiceUrl?.('piped') || null;
    const pipedAdapter = pipedHost
      ? new YouTubeAdapter({
          host: pipedHost,
          httpClient: new HttpClient({ logger }),
          logger: logger.child?.({ module: 'youtube-adapter' }) || logger,
        })
      : null;
    registry.register(
      new YouTubeContentSource({
        pipedAdapter, streamAdapter, logger,
        // One cached `yt-dlp -J` per video: the playable pick and the quality ladder.
        ytdlpLookup: new YouTubeYtDlpLookup({
          probe: (url) => ytDlpAdapter.probe(url, { includeFormats: true }),
          logger: logger.child?.({ module: 'youtube-ytdlp' }) || logger,
        }),
      }),
      { category: 'media', provider: 'youtube' }
    );
  }
}

/**
 * `plex-live:<slug>` — Plex's free live TV channels (watch.plex.tv/live-tv),
 * read from plex.tv with the media library's account token and played through
 * the `plex-live` proxy. Skipped when there is no Plex token.
 */
export function registerPlexLiveTvProvider({ registry, config, deps }) {
  const token = config.plex?.token;
  if (!token) return;
  const logger = deps.logger || console;
  const lineup = new PlexLiveTvLineup({
    token,
    httpClient: new HttpClient({ logger }),
    logger: logger.child?.({ module: 'plex-live' }) || logger,
  });
  registry.register(
    new PlexLiveTvContentSource({ lineup, logger: logger.child?.({ module: 'plex-live' }) || logger }),
    { category: 'media', provider: 'plex-live' }
  );
}
