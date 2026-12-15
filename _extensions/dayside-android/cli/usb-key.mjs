#!/usr/bin/env node

import { createPrivateKey, randomUUID, sign } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export function makeCertificate({ vendorId, productId, serial, label, expiresAt }, privateKey, now = Date.now()) {
  for (const id of [vendorId, productId]) {
    if (!Number.isInteger(id) || id < 0 || id > 0xffff) {
      throw new Error('USB vendor and product IDs must be integers from 0 to 65535');
    }
  }
  if (!serial?.trim() || !label?.trim()) throw new Error('USB serial and label are required');
  if (expiresAt !== null && (!Number.isSafeInteger(expiresAt) || expiresAt <= now)) {
    throw new Error('Expiration must be in the future');
  }
  const key = createPrivateKey(privateKey);
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails.namedCurve !== 'prime256v1') {
    throw new Error('A P-256 household private key is required');
  }

  const claims = {
    v: 1,
    keyId: randomUUID(),
    vendorId,
    productId,
    serial,
    issuedAt: now,
    expiresAt,
    label,
    unlocks: 'parent',
  };
  const statement = Buffer.from(JSON.stringify(claims));
  const file = JSON.stringify({
    statement: statement.toString('base64'),
    signature: sign('sha256', statement, key).toString('base64'),
  });
  if (Buffer.byteLength(file) > 8192) throw new Error('DAYSIDE.KEY exceeds the tablet’s size limit');
  return { claims, file };
}

async function readRegistry(path) {
  try {
    const registry = JSON.parse(await readFile(path, 'utf8'));
    if (registry.v !== 1 || !Array.isArray(registry.issued) || !Array.isArray(registry.revoked)) {
      throw new Error('Invalid USB key registry');
    }
    return registry;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { v: 1, issued: [], revoked: [] };
  }
}

async function writeAtomic(path, contents) {
  const pending = `${path}.${randomUUID()}.tmp`;
  await writeFile(pending, contents, { flag: 'wx', mode: 0o600 });
  try {
    await rename(pending, path);
  } finally {
    await rm(pending, { force: true });
  }
}

async function updateRegistry(path, update) {
  if (!path) throw new Error('--registry is required');
  const lock = `${path}.lock`;
  await mkdir(lock, { mode: 0o700 });
  try {
    return await update(await readRegistry(path));
  } finally {
    await rm(lock, { recursive: true });
  }
}

async function main(args) {
  const command = args[0]?.startsWith('--') ? 'issue' : args.shift();
  const { values } = parseArgs({
    args,
    options: {
      volume: { type: 'string' },
      registry: { type: 'string' },
      'key-id': { type: 'string' },
      tablet: { type: 'string' },
      'every-seconds': { type: 'string' },
      'signing-key': { type: 'string' },
      vendor: { type: 'string' },
      product: { type: 'string' },
      serial: { type: 'string' },
      label: { type: 'string' },
      expires: { type: 'string' },
    },
  });
  if (!values.registry) throw new Error('--registry is required');
  if (command === 'list' || command === 'revoked') {
    const registry = await readRegistry(values.registry);
    return command === 'list' ? registry : registry.revoked.map(entry => entry.keyId);
  }
  if (command === 'sync') {
    const token = process.env.DAYSIDE_USB_TABLET_TOKEN;
    if (!values.tablet || !token) throw new Error('--tablet and DAYSIDE_USB_TABLET_TOKEN are required');
    const url = new URL('/usb-key/revoke', values.tablet);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Tablet URL must use HTTP or HTTPS');
    const sync = async () => {
      const registry = await readRegistry(values.registry);
      const response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: { 'content-type': 'application/json', 'x-dayside-token': token },
        body: JSON.stringify({ keyIds: registry.revoked.map(entry => entry.keyId) }),
      });
      if (!response.ok) throw new Error(`Tablet rejected revocation sync (HTTP ${response.status})`);
      return await response.json();
    };
    if (!values['every-seconds']) return await sync();
    const seconds = Number(values['every-seconds']);
    if (!Number.isInteger(seconds) || seconds < 10 || seconds > 3600) {
      throw new Error('--every-seconds must be an integer from 10 to 3600');
    }
    for (;;) {
      try {
        process.stdout.write(JSON.stringify(await sync()) + '\n');
      } catch (error) {
        console.error(`Revocation sync will retry: ${error.message}`);
      }
      await delay(seconds * 1000);
    }
  }
  if (command === 'revoke') {
    return updateRegistry(values.registry, async registry => {
      const keyId = values['key-id'];
      if (registry.revoked.some(entry => entry.keyId === keyId)) return { keyId, revoked: true };
      if (!registry.issued.some(entry => entry.keyId === keyId)) throw new Error('Unknown key ID');
      registry.revoked.push({ keyId, revokedAt: Date.now() });
      await writeAtomic(values.registry, JSON.stringify(registry));
      return { keyId, revoked: true };
    });
  }
  if (command !== 'issue' || !values.volume || !values['signing-key'] || !values.vendor || !values.product) {
    throw new Error('Usage: usb-key.mjs issue --registry PATH --volume PATH --signing-key PEM --vendor ID --product ID --serial SN --label LABEL [--expires DATE]');
  }
  const { claims, file } = makeCertificate({
    vendorId: Number(values.vendor),
    productId: Number(values.product),
    serial: values.serial,
    label: values.label,
    expiresAt: values.expires ? Date.parse(values.expires) : null,
  }, await readFile(values['signing-key']));
  return updateRegistry(values.registry, async registry => {
    const matches = entry => entry.vendorId === claims.vendorId && entry.productId === claims.productId
      && entry.serial === claims.serial;
    for (const entry of registry.issued.filter(matches)) {
      if (!registry.revoked.some(revoked => revoked.keyId === entry.keyId)) {
        registry.revoked.push({ keyId: entry.keyId, revokedAt: claims.issuedAt });
      }
    }
    registry.issued = [...registry.issued.filter(entry => !matches(entry)), claims];
    // Record the new ID before putting a usable certificate on removable media.
    const destination = join(values.volume, 'DAYSIDE.KEY');
    const staged = `${destination}.${claims.keyId}.pending`;
    await writeFile(staged, file, { flag: 'wx', mode: 0o600 });
    try {
      await writeAtomic(values.registry, JSON.stringify(registry));
      await rename(staged, destination);
    } finally {
      await rm(staged, { force: true });
    }
    return claims;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(result => {
    process.stdout.write(JSON.stringify(result) + '\n');
  }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
