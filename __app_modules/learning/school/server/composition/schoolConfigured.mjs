/** Whether a household has a present, non-disabled School configuration. */
export function isSchoolConfigured(config) {
  return config != null && typeof config === 'object' && !Array.isArray(config)
    && Object.keys(config).length > 0 && config.enabled !== false;
}

/** The lifecycle owns worksheets, book panels, reading, and media lessons. */
export function isSchoolLifecycleEnabled(config) {
  return isSchoolConfigured(config) && config.lifecycle?.enabled === true;
}
