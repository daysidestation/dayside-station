// Newly claimed stations record no incoming hardware events until an
// administrator opts in. Upgrades keep legacy subscribers unless the operator
// explicitly changes that relay. An invalid explicit value never enables one.
export function createRelayInputPolicy(configService) {
  const optIn = configService.get?.('app.relay_inputs') === 'opt-in';
  return function accepts(config) {
    return Object.hasOwn(config ?? {}, 'relay_input') ? config.relay_input === true : !optIn;
  };
}

// On upgrades, missing relay settings may permit input. Distinguish a file
// that failed validation so its relay stays off without retrying it at boot.
export function readRelayInputConfig(configService, householdId, app) {
  return configService.getHouseholdAppConfig(householdId, app, { invalid: { relay_input: false } }) ?? {};
}
