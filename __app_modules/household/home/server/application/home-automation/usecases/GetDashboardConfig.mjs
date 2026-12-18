import { projectDashboardConfig } from './projectDashboardConfig.mjs';
export class GetDashboardConfig {
  #configRepository;
  #logger;
  constructor({ configRepository, logger }) {
    if (!configRepository) throw new Error('GetDashboardConfig: configRepository required');
    this.#configRepository = configRepository;
    this.#logger = logger || console;
  }
  async execute({ access } = {}) {
    return projectDashboardConfig(await this.#configRepository.load(), access);
  }
}
export default GetDashboardConfig;
