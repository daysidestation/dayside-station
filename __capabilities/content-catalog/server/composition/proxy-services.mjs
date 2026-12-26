import { ProxyMediaService } from "../application/proxy/ProxyMediaService.mjs";
import { CompositeHeroService } from "../application/proxy/CompositeHeroService.mjs";
import { PageRenditionService } from "../application/proxy/PageRenditionService.mjs";
import { RemoteThumbnailService } from "../application/proxy/RemoteThumbnailService.mjs";
import { DynamicStreamService } from "../application/proxy/DynamicStreamService.mjs";
import { MintPlaybackStream } from "../application/proxy/MintPlaybackStream.mjs";
import { ReleaseStreamSession } from "../application/proxy/ReleaseStreamSession.mjs";
import { GetSubtitleSidecar } from "../application/proxy/GetSubtitleSidecar.mjs";
import { openFileAudioStream, openProviderAudioStream } from "#adapters/content/media/files/FileAudioRendition.mjs";
import { FilesystemProxyMediaRepository } from "#adapters/proxy/FilesystemProxyMediaRepository.mjs";
import { TalkAudioRendition } from "../adapters/text/TalkAudioRendition.mjs";
import { FilesystemProxyAssetCache } from "#adapters/proxy/FilesystemProxyAssetCache.mjs";
import { KomgaCompositeImageSource } from "#adapters/proxy/KomgaCompositeImageSource.mjs";
import { KomgaPageImageSource } from "#adapters/proxy/KomgaPageImageSource.mjs";
import { DeviceFileThumbnailSource } from "#adapters/proxy/DeviceFileThumbnailSource.mjs";
import { HttpDynamicStreamGateway } from "#adapters/proxy/HttpDynamicStreamGateway.mjs";
import { SourcePlaybackStreamGateway } from "#adapters/proxy/SourcePlaybackStreamGateway.mjs";
import { RegistrySubtitleStreamGateway } from "#adapters/proxy/RegistrySubtitleStreamGateway.mjs";
import { compositeHeroImage } from "#rendering/canvas/compositeHero.mjs";
import { renderPageRendition } from "#rendering/canvas/pageRendition.mjs";
import { assertPublicHttpUrl } from '#system/http/publicUrl.mjs';
import { allowedWebHosts } from './webHosts.mjs';

/** Names a stream may come from although they lead inside the house: those the household allowed, and its own Piped. */
function ownStreamHosts(configService) {
  let piped = [];
  try { piped = [new URL(configService.resolveServiceUrl('piped')).hostname.toLowerCase()]; } catch { /* not configured */ }
  return [...allowedWebHosts(configService), ...piped];
}

export function createCatalogProxyServices({ logger, mediaBasePath, registry, proxyService, configService, retroarchProxy, releasedStreamSessions = null }) {
  const proxyLogger = logger.child?.({ module: 'proxy-api' }) || logger;
  const proxyAssetCache = new FilesystemProxyAssetCache({ mediaBasePath });
  const proxyMediaService = new ProxyMediaService({
    repository: new FilesystemProxyMediaRepository({
      registry, mediaBasePath, logger: proxyLogger,
      audioStreams: { file: openFileAudioStream, provider: openProviderAudioStream },
      providerAccess: source => proxyService?.getAdapter?.(source)?.checkShutoffValve?.(),
    }),
    talkAudio: mediaBasePath ? new TalkAudioRendition({ mediaBasePath, logger: proxyLogger }) : null,
  });
  const playbackStreamGateway = new SourcePlaybackStreamGateway({ registry, logger: proxyLogger });
  const mintPlaybackStream = new MintPlaybackStream({ gateway: playbackStreamGateway, releasedSessions: releasedStreamSessions });
  // Released stream sessions (spec S4): the store is shared with the Plex proxy, which
  // answers 410 for them, so composition creates it once and hands it to both.
  const releaseStreamSession = releasedStreamSessions
    ? new ReleaseStreamSession({ gateway: playbackStreamGateway, store: releasedStreamSessions, logger: proxyLogger })
    : null;
  const getSubtitleSidecar = new GetSubtitleSidecar({
    gateway: new RegistrySubtitleStreamGateway({ registry }),
    logger: proxyLogger,
  });
  const compositeHeroService = new CompositeHeroService({
    cache: proxyAssetCache,
    source: new KomgaCompositeImageSource({ adapter: proxyService?.getAdapter?.('komga') }),
    render: compositeHeroImage,
  });
  // One Komga page at a screen's width. The source asks Komga directly, so a
  // failure stays a failure (the generic Komga mount answers with a placeholder).
  const pageRenditionService = new PageRenditionService({
    cache: proxyAssetCache,
    source: new KomgaPageImageSource({ adapter: proxyService?.getAdapter?.('komga') }),
    render: renderPageRendition,
    logger: proxyLogger,
  });
  const dynamicStreamService = new DynamicStreamService({
    gateway: new HttpDynamicStreamGateway({
      checkUrl: async (url) => { await assertPublicHttpUrl(url, { allowHosts: ownStreamHosts(configService) }); },
      getProfiles: () => configService?.getStreamingProfiles?.() || [],
    }),
    logger: proxyLogger,
  });
  const remoteThumbnailService = retroarchProxy
    ? new RemoteThumbnailService({
      cache: proxyAssetCache,
      source: new DeviceFileThumbnailSource({
        fileSource: retroarchProxy.fileSource,
        thumbnailsPath: retroarchProxy.thumbnailsPath,
      }),
      delay: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
      retryDelayMs: 1500,
      logger: proxyLogger,
    })
    : null;
  return { proxyLogger, proxyMediaService, mintPlaybackStream, releaseStreamSession, getSubtitleSidecar, compositeHeroService, pageRenditionService, dynamicStreamService, remoteThumbnailService };
}

// The Plex transcode-policy version, for consumers keyed by it (playback risk
// memory's environmentVersion). Re-exported here so composition never reaches
// into the provider adapter directly.
export { TRANSCODE_POLICY_VERSION as PLEX_TRANSCODE_POLICY_VERSION } from "../adapters/providers/plex/transcodeProfile.mjs";
