import { AuthorizationError } from '#apps/common/errors/SemanticErrors.mjs';

export class ActivateDashboardScene {
  #configRepository;
  #haGateway;
  #logger;

  constructor({ configRepository, haGateway, logger }) {
    if (!configRepository) throw new Error('ActivateDashboardScene: configRepository required');
    if (!haGateway)        throw new Error('ActivateDashboardScene: haGateway required');
    this.#configRepository = configRepository;
    this.#haGateway = haGateway;
    this.#logger = logger || console;
  }

  async execute({ sceneId, runHomeCommand }) {
    const config = await this.#configRepository.load();
    const allowed = (config.summary?.scenes || []).some(s => s.id === sceneId);
    if (!allowed) {
      throw new AuthorizationError(`Scene ${sceneId} is not on dashboard`, { sceneId });
    }
    this.#logger.info?.('home.dashboard.scene.activate', { sceneId });
    const effect = () => this.#haGateway.activateScene(sceneId);
    return typeof runHomeCommand === 'function' ? runHomeCommand('scene', sceneId, effect) : effect();
  }
}
export default ActivateDashboardScene;
