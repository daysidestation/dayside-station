/** A disabled or absent household shopping config never enters the scheduled job queue. */
export function shouldScheduleShopping(configService, serviceId, options = {}) {
  if (serviceId !== 'shopping') return true;
  try {
    const username = options.username || configService.getHeadOfHousehold?.();
    if (!username) return false;
    const householdId = configService.getUserHouseholdId?.(username);
    const config = configService.getHouseholdAppConfig?.(householdId, 'harvest');
    return config?.shopping != null && config.shopping.enabled !== false;
  } catch {
    // Let the adapter report an actionable config error instead of hiding it.
    return true;
  }
}
