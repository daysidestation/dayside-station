import { createLivestreamRouter } from "./api/livestream.mjs";
import { NodeApplicationScheduler } from "#adapters/scheduling/NodeApplicationScheduler.mjs";
import { YamlConfigFileStore } from "#adapters/persistence/yaml/YamlConfigFileStore.mjs";
import { createMediaPathPolicy } from "./adapters/mediaConfinement.mjs";

export async function installLivestream({ configService, rootLogger, eventBus, mediaBasePath, v1Routers }) {
  const { ChannelManager } = await import("./application/ChannelManager.mjs");
  const { FFmpegStreamAdapter } = await import("./adapters/FFmpegStreamAdapter.mjs");
  const { SourceFeeder } = await import("./adapters/SourceFeeder.mjs");
  const { StreamChannelRuntimeAdapter } = await import("./adapters/StreamChannelRuntimeAdapter.mjs");
  const programsBasePath = configService.getHouseholdPath('livestream/programs');
  const livestreamConfigFiles = new YamlConfigFileStore({ logger: rootLogger.child({ module: 'livestream-config' }) });
  const mediaPaths = createMediaPathPolicy({
    mediaBasePath,
    programsBasePath,
    loadConfig: () => configService.getHouseholdAppConfig(null, 'livestream'),
  });
  const channelManager = new ChannelManager({
    broadcastEvent: (topic, payload) => eventBus.broadcast(topic, payload),
    createChannelRuntime: (opts) => new StreamChannelRuntimeAdapter({
      ...opts,
      createEncoder: (encoderOpts) => new FFmpegStreamAdapter(encoderOpts),
      createFeeder: (feederOpts) => new SourceFeeder({
        ...feederOpts,
        resolveMediaAsset: mediaPaths.resolveMediaAsset,
      }),
    }),
    loadProgram: async (programPath) => {
      const program = await livestreamConfigFiles.readYaml(mediaPaths.resolveProgramPath(programPath));
      mediaPaths.remember(program);
      return program;
    },
    // The household's own channels (livestream/config.yml `channels`).
    loadDefinitions: () => configService.getHouseholdAppConfig(null, 'livestream')?.channels ?? [],
    // Programs compare the time of day, so they are handed a date.
    clock: () => new Date(),
    random: Math.random,
    scheduler: new NodeApplicationScheduler(),
    logger: rootLogger.child({ module: 'livestream' }),
  });

  v1Routers.livestream = createLivestreamRouter({
    channelManager,
    logger: rootLogger.child({ module: 'livestream-api' }),
  });
  // Event-driven module: a boot line tells an idle week from one it never started.
  rootLogger.child({ module: 'livestream' }).info?.('livestream.ready', {});


}
