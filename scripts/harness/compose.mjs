/**
 * Compose files for test installations, and the rules every such file must keep.
 * The runner lints what it wrote before anything may use it.
 */
import yaml from 'js-yaml';
import { isAbsolute, normalize, relative } from 'node:path';

const inside = (parent, child) => { const path = relative(parent, normalize(child)); return !path.startsWith('..') && !isAbsolute(path); };
const serviceKeys = new Set(['image', 'command', 'entrypoint', 'environment', 'volumes', 'networks', 'ports', 'read_only', 'cap_drop', 'security_opt', 'tmpfs', 'user', 'working_dir']);

export function composeFor({ installationId, root, port, image = 'dayside-station:test' }) {
  return yaml.dump({
    name: 'dayside-test-' + installationId,
    services: { station: {
      image,
      entrypoint: ['node', '--require', './scripts/harness/outbound.cjs', '__backend/index.js'],
      environment: {
        NODE_ENV: 'test', DAYSIDE_ENV: 'test', ENABLE_CRON: 'true', DAYSIDE_IAM_CONTRACTS: '1',
        DAYSIDE_BASE_PATH: '/synthetic/base', DAYSIDE_DATA_PATH: '/synthetic/base/data',
        DAYSIDE_HARNESS_URL: 'http://127.0.0.1:3199', DAYSIDE_HARNESS_KEY_FILE: '/synthetic/private/harness',
      },
      volumes: [`${root}:/synthetic`],
      networks: ['synthetic'],
      ports: [`127.0.0.1:${port}:3111`],
      cap_drop: ['ALL'], security_opt: ['no-new-privileges:true'],
    } },
    // An internal network has no route out of the host.
    networks: { synthetic: { internal: true } },
  }, { lineWidth: -1 });
}

/** @returns {string[]} what is wrong. Anything not known to be harmless is refused. */
export function lintCompose(text, { root }) {
  const problems = [];
  let file;
  try { file = yaml.load(text); } catch { return ['the file is not valid YAML']; }
  const known = (value, keys, where) => {
    for (const key of Object.keys(value ?? {})) if (!keys.has(key)) problems.push(`${where} may not use ${key}`);
  };
  known(file, new Set(['name', 'services', 'networks']), 'the file');
  if (!/^dayside-test-[a-z0-9-]+$/.test(file?.name ?? '')) problems.push('the project name is not a test name');
  const networks = Object.entries(file?.networks ?? {});
  if (!networks.length) problems.push('a private network is required');
  for (const [name, network] of networks) {
    if (network?.internal !== true || Object.keys(network).length !== 1) problems.push(`network ${name} is not private to this installation`);
  }
  const services = Object.entries(file?.services ?? {});
  if (!services.length) problems.push('there is no service');
  for (const [name, service] of services) {
    known(service, serviceKeys, `service ${name}`);
    if (!Array.isArray(service.networks) || !service.networks.length || service.networks.some(id => !file.networks?.[id])) {
      problems.push(`service ${name} must use the private network only`);
    }
    for (const volume of service.volumes ?? []) {
      const source = typeof volume === 'string' ? volume.split(':')[0] : null;
      if (!source || !isAbsolute(source) || !inside(root, source)) problems.push(`service ${name} mounts ${JSON.stringify(volume)} from outside the test folder`);
    }
    for (const port of service.ports ?? []) {
      if (typeof port !== 'string' || !/^127\.0\.0\.1:\d+:\d+$/.test(port)) problems.push(`service ${name} opens ${JSON.stringify(port)} beyond this machine`);
    }
    if (service.environment?.DAYSIDE_ENV !== 'test') problems.push(`service ${name} is not marked as a test environment`);
  }
  return problems;
}
