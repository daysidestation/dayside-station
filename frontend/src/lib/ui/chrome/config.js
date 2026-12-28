import { parse } from 'yaml';

function checkKeys(value, keys, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(path);
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new Error(`${path}.${key}`);
  }
}

function checkText(value, key) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(key);
}

function checkId(value, key) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(value)) {
    throw new Error(key);
  }
}

export function parseChrome(source, expectedApp, allowedTabs) {
  const config = parse(source, { strict: true, uniqueKeys: true, maxAliasCount: 10 });
  checkKeys(config, ['app', 'name', 'layout', 'header', 'capabilities', 'tabs'], 'chrome');
  const { app, name, tabs = [] } = config;
  checkId(app, 'app');
  if (app !== expectedApp) throw new Error('app');
  checkText(name, 'name');

  const options = {
    width: ['standard', 'wide', 'fluid', 'compact'],
    navigation: ['none', 'tabs', 'sidebar'],
    mobileNavigation: ['bottom', 'drawer'],
  };
  const layout = {
    width: 'standard',
    navigation: tabs?.length ? 'tabs' : 'none',
    mobileNavigation: 'bottom',
    ...config.layout,
  };
  checkKeys(config.layout === undefined ? {} : config.layout, Object.keys(options), 'layout');
  for (const [key, values] of Object.entries(options)) {
    if (!values.includes(layout[key])) throw new Error(`layout.${key}`);
  }

  const header = { userSwitcher: false, notifications: false, appearance: false, settings: false };
  const capabilities = { quickCapture: false, commandPalette: false, configurableDashboard: false };
  if (config.header !== undefined) checkKeys(config.header, Object.keys(header), 'header');
  if (config.capabilities !== undefined) {
    checkKeys(config.capabilities, [...Object.keys(capabilities), 'assistant'], 'capabilities');
  }
  for (const [key, value] of Object.entries({ ...config.header, ...config.capabilities })) {
    if (key === 'assistant') checkId(value, 'capabilities.assistant');
    else if (typeof value !== 'boolean') throw new Error(key);
  }

  if (!Array.isArray(tabs)) throw new Error('tabs');
  const ids = new Set();
  for (const tab of tabs) {
    checkKeys(tab, ['id', 'label', 'icon'], 'tabs');
    checkId(tab.id, 'tabs.id');
    if (!allowedTabs.includes(tab.id) || ids.has(tab.id)) throw new Error('tabs.id');
    ids.add(tab.id);
    checkText(tab.label, 'tabs.label');
    if (tab.icon !== undefined) checkId(tab.icon, 'tabs.icon');
  }
  return {
    app, name, layout, tabs,
    header: { ...header, ...config.header },
    capabilities: { ...capabilities, ...config.capabilities },
  };
}
