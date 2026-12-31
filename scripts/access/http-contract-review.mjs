// Review the historical omissions against the installed compiler's rendered document.
// Only operation metadata is emitted. Keep the capture and payloads private.
import { inventoryRevision } from './preflight/provenance.mjs';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { resolveApiReference } from '#system/http/apiDocumentTraversal.mjs';
import { validateApiDocument } from '#composition/access/openApiValidation.mjs';
import { httpPath } from '#composition/access/contractCatalog.mjs';
import { publishedHttp } from '#composition/access/catalogEvidence.mjs';
import { compileInventory, lacksBodyExample } from './check-api-contracts.mjs';
import { contractTree, declarationsAt } from './contract-tree.mjs';

const audit = 'ea7b0546fe';
const idOf = row => row.operationId + (row.variant ? '~' + row.variant : '');
const upload = new Map();
function samples(ids, limitBytes, source, instruction) {
  for (const id of ids) upload.set(id, { limitBytes, source, instruction });
}
const MiB = 1024 ** 2;
const school = '__app_modules/learning/school/server/api/';
const silence = 'Encode a second of generated silence as WebM and send as audio/webm.';
samples(['emulator.save.system.gameId.put', 'emulator.state.system.gameId.slot.put'], 8 * MiB,
  '__app_modules/games/emulator/server/api/emulator.mjs', 'Use a small synthetic byte buffer for a disposable game fixture.');
samples(['school.calc.devices.identify.post', 'school.calc.devices.deviceId.observe.post', 'school.calc.devices.deviceId.requests.post'],
  128 * 1024, school + 'schoolCalc.mjs', 'Use an invented calculator relay packet in the test harness. Random bytes may be rejected.');
samples(['card', 'word'].flatMap(name => ['', 'test.'].map(part =>
  `school.${name}-ladder.${part}sittings.sittingId.recordings.itemId.post`)), 10 * MiB, school + 'school.cardLadder.mjs', silence);
samples(['language', 'sentence-ladder'].flatMap(name => ['recording', 'transcribe'].map(action =>
  `school.${name}.users.userId.${action}.post`)), 25 * MiB, school + 'language.mjs', silence);
samples(['school.debrief.learnerId.day.day.take.post'], 10 * MiB, school + 'schoolDebrief.mjs', silence);
samples(['school.gratitude.learnerId.day.day.take.post'], 10 * MiB, school + 'schoolGratitude.mjs', silence);
samples(['media.content.filter.ratingKey.clips.name.put'], 200 * MiB,
  '__app_modules/media/media-library/server/application/content-filter/usecases/ContentFilterClips.mjs',
  'Use a generated one-frame solid color MP4 and a synthetic clip claim.');
const quick = '__capabilities/quick-input/server/api/quickInputRoute.mjs';
samples(['journalist.voice.post', 'journalist.memo.post', 'nutribot.voice.post'], 25 * MiB, quick, silence);
samples(['nutribot.photo.post'], 15 * MiB, quick, 'Send a generated solid color PNG without metadata.');
samples(['admin.images.upload.post'], 5 * MiB, '__backend/src/3_applications/admin/AdminImageService.mjs',
  'Attach a generated PNG without metadata as the image field of a multipart form.');

// The audited declaration was wrong here and the published one follows the code. Each entry names the exact
// differences it allows; any other difference stays an issue, and so does an entry that no longer matches one.
const corrections = new Map();
function corrected(ids, codes, reason) {
  for (const id of ids) corrections.set(id, { codes: [...codes].sort(), reason });
}
corrected(['journalist.voice.post', 'journalist.memo.post'], ['parameter', 'parameter'],
  'quickInputRoute.mjs refuses a sound without its device name (403) or its user (400): both are required.');
corrected(['proxy.plex-live.base.get', 'proxy.plex-live.base.head'],
  ['success', 'missing-status-200', 'missing-status-206', 'missing-status-default'],
  'The live TV mount serves channel paths only: its root answers 404, or 503 without a token.');
corrected(['proxy.plex-live-art.base.get', 'proxy.plex-live-art.base.head'], ['missing-status-206', 'missing-status-default'],
  'The artwork mount serves files under epg/cms only: its root answers 404, or a whole placeholder picture.');
corrected(['school.progress.reflections.post'], ['required-field'],
  'RecordLearningReflection.mjs accepts a reflection without a learning block: it is optional.');
corrected(['recording', 'transcribe'].map(action => `school.sentence-ladder.users.userId.${action}.post`), ['media'],
  'language.mjs also takes wav audio on these routes.');

function refusal(row) {
  const owner = row.registeredDispatch?.owner;
  const id = row.operationId;
  if (owner === 'learning' && row.registeredDispatch.conditionalPolicy === 'learning-asset-visibility')
    return [404, 'learningDispatch.mjs conceals private assets and missing proof as missing assets.'];
  if (id === 'school.activity.post') return [403, 'inheritedHttp.mjs requires an admitted station with activity enabled.'];
  if (owner === 'school' || owner === 'measures') return [401, 'inheritedHttp.mjs account admission requires a current session.'];
  if (owner === 'proxy') return [403, '__backend/api.contract.test.mjs checks missing proof and denied playback before delivery.'];
  if (id === 'device.deviceId.offline-progress.post') return [403, 'device.mjs phoneProgress rejects unverifiable phones, binding revisions and partitions.'];
  if (id === 'prewarm.redeem.get') return [404, 'prewarm.mjs treats an expired or unknown one-use token as missing. Wrong household or screen returns 403.'];
  if (id.endsWith('.telegram.post')) return [403, 'intakeDispatch.mjs rejects missing secrets and signed-in callers. The bot acknowledges a wrong secret with 200 without handling the message.'];
  if (owner === 'nutrition') return [403, 'intakeDispatch.mjs tries device proof without an account. The intake tests reject an unknown device or sender.'];
  if (owner === 'fitness') return [403, 'fitness.mjs rejects a failed provider challenge or event sender at the webhook.'];
  if (row.owner === '__capabilities/iam') return [403, id.startsWith('explorer.')
    ? 'apiExplorer.mjs gate refuses a missing or stale session before simulation or discovery.'
    : 'administration.mjs and Administration.mjs refuse a missing household identity or administrator role.'];
  return null;
}

export function auditFlags(manifests) {
  const effects = new Map(manifests.flatMap(m => m.permissions.map(p => [p.id, p.effects])));
  return manifests.flatMap(({ owner, operations }) => operations.filter(row => row.channel === 'http').flatMap(row => {
    const { requestBody, responses, description } = row.http;
    const flags = [];
    if (requestBody && !Object.values(requestBody.content ?? {}).some(item => item.examples || Object.hasOwn(item, 'example'))) flags.push('example');
    if (!description) flags.push('description');
    for (const status of [401, 403]) if (row.access === 'protected' && !responses[status]) flags.push(String(status));
    return flags.length ? [{ ...row, owner, flags, effects: effects.get(row.action) }] : [];
  }));
}

export function verifyHistoricalFlags(rows, flagged) {
  const issues = [];
  const expected = new Map(flagged.map(row => [idOf(row), row.flags]));
  if (expected.size !== 492 || flagged.length !== expected.size) issues.push({ code: 'historical-ids' });
  for (const [flag, count] of Object.entries({ example: 22, description: 13, 401: 477, 403: 22 })) {
    if (flagged.filter(row => row.flags.includes(flag)).length !== count) issues.push({ code: 'historical-count', flag });
  }
  for (const { id, flags } of rows) {
    if (!isDeepStrictEqual(expected.get(id), flags) || !expected.delete(id)) issues.push({ code: 'unexpected-disposition', id });
  }
  for (const id of expected.keys()) issues.push({ code: 'missing-disposition', id });
  return issues;
}

export function reviewHttp(document, flagged) {
  const issues = validateApiDocument(document);
  const resolve = item => {
    const seen = new Set();
    while (item?.$ref && !seen.has(item.$ref)) {
      seen.add(item.$ref);
      item = resolveApiReference(item.$ref, document);
    }
    return item?.$ref ? null : item;
  };
  const published = new Map(publishedHttp(document).map(row => [idOf(row), row]));
  const settle = result => {
    const correction = corrections.get(result.id);
    if (!correction) return result;
    const own = issues.filter(issue => issue.id === result.id);
    if (!isDeepStrictEqual(own.map(issue => issue.code).sort(), correction.codes)) {
      issues.push({ id: result.id, code: 'unmatched-correction' });
      return result;
    }
    for (const issue of own) issues.splice(issues.indexOf(issue), 1);
    return { ...result, correction };
  };
  const rows = flagged.map(row => {
    const id = idOf(row);
    const fail = code => issues.push({ id, code });
    const actual = published.get(id);
    const test = row.owner === '__capabilities/iam' ? 'tests/isolated/composition/iamCatalog.test.mjs'
      : row.owner === '__capabilities/device-dispatch' ? 'tests/isolated/composition/nfcContract.test.mjs'
        : row.owner + '/api.contract.test.mjs';
    const result = { id, owner: row.owner, flags: row.flags, operation: row.operation, ownerSuite: test };
    if (!actual) {
      fail('missing-publication');
      return settle(result);
    }
    const { path, method } = actual;
    const expected = httpPath(row.operation, { unprotected: row.access !== 'protected' });
    if (method !== expected.method || path !== expected.path) fail('address');
    const op = document.paths[path][method.toLowerCase()];
    const iam = op['x-dayside-iam'].variants[row.variant];
    if (actual.action !== row.action || actual.access !== row.access || !isDeepStrictEqual(actual.selector, row.selector)) fail('binding');
    if (row.action && (!iam.effects?.length || !isDeepStrictEqual(iam.effects, row.effects))) fail('effects');
    if (!isDeepStrictEqual(op.security, row.http.security)) fail('security');
    if (!op.description?.trim()) fail('description');
    const parameters = (op.parameters ?? []).map(resolve);
    if (parameters.length < (row.http.parameters?.length ?? 0)) fail('missing-parameter');
    for (const expected of row.http.parameters ?? []) {
      if (!expected.$ref && !parameters.some(p => p?.name === expected.name && p.in === expected.in
          && Boolean(p.required) === Boolean(expected.required))) fail('parameter');
    }
    if (parameters.some(p => !p?.schema && !p?.content)) fail('parameter-schema');
    for (const [, name] of path.matchAll(/\{([^}]+)\}/g)) {
      if (!parameters.some(p => p?.name === name && p.in === 'path' && p.required)) fail('path-parameter');
    }
    const media = (content, side) => Object.entries(content ?? {}).map(([type, raw]) => {
      const item = resolve(raw);
      const schema = resolve(item?.schema);
      if (schema == null) fail(side + '-schema');
      const examples = Number(Object.hasOwn(item ?? {}, 'example')) +
        Object.values(item?.examples ?? {}).filter(e => Object.hasOwn(resolve(e) ?? {}, 'value')).length;
      return { type, examples, required: schema?.required, binary: schema?.format === 'binary' };
    });
    const body = resolve(op.requestBody);
    const request = media(body?.content, 'request');
    if (row.http.requestBody && (!body || !request.length || body.required !== row.http.requestBody.required)) fail('request-body');
    for (const [type, media] of Object.entries(row.http.requestBody?.content ?? {})) {
      const current = request.find(item => item.type === type);
      if (media.schema?.required?.some(name => !current?.required?.includes(name))) fail('required-field');
    }
    if (lacksBodyExample(body, row.selector, resolve)) fail('request-example');
    if (row.http.requestBody?.content && !isDeepStrictEqual(Object.keys(row.http.requestBody.content).sort(),
      request.map(m => m.type).sort())) fail('media');
    if (row.flags.includes('example') && !upload.has(id) && !request.some(m => m.examples)) fail('unexplained-example');
    if (upload.has(id)) {
      const multipart = id === 'admin.images.upload.post';
      if (!request.length || !request.every(m => multipart
        ? m.type === 'multipart/form-data' && m.required?.includes('image')
          && body.content[m.type].schema.properties?.image?.format === 'binary'
        : m.binary)) fail('upload-shape');
      result.upload = { ...upload.get(id), reason: 'Binary payload. Use only a disposable synthetic installation with external services stubbed.' };
    }
    const responses = Object.fromEntries(Object.entries(op.responses).map(([code, raw]) => {
      const response = resolve(raw);
      if (!response?.description) fail('response-' + code);
      const content = media(response?.content, code);
      if (method !== 'HEAD' && !content.length && code !== '302') fail('missing-content-' + code);
      if (content.some(m => !m.binary && !m.examples)) fail('response-example-' + code);
      return [code, { reference: raw.$ref, description: response?.description, content }];
    }));
    if (!Object.keys(responses).some(code => /^[23]/.test(code))) fail('success');
    if (!Object.keys(responses).some(code => /^[45]/.test(code))) fail('error');
    for (const code of Object.keys(row.http.responses)) if (!responses[code]) fail('missing-status-' + code);
    const dispositions = {};
    for (const code of row.flags.filter(code => ['401', '403'].includes(code))) {
      const [status, reason] = refusal(row) ?? [];
      if (!status || !responses[status]) fail('unexplained-' + code);
      else if (status !== Number(code) && responses[code]) fail('unexpected-' + code);
      else dispositions[code] = { status, reason };
    }
    return settle({ ...result, description: op.description, effects: iam.effects, security: op.security,
      parameters: parameters.map(p => ({ in: p?.in, name: p?.name, required: p?.required === true })),
      requiredBody: body?.required, request, responses, dispositions });
  });
  return { audit, counts: Object.fromEntries(['example', 'description', '401', '403'].map(flag =>
    [flag, rows.filter(row => row.flags.includes(flag)).length])), rows, issues, complete: !issues.length };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const inventory = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  inventoryRevision(inventory);
  if (!inventory.rows?.length || !Array.isArray(inventory.actions)) throw Error('Missing installed inventory');
  const compiled = compileInventory(inventory);
  if (!compiled.openApi || compiled.issues.length) throw Error(JSON.stringify(compiled.issues.slice(0, 5)));
  const { paths, read } = contractTree(audit);
  const flagged = auditFlags(declarationsAt(paths, read));
  const report = reviewHttp(compiled.openApi, flagged);
  report.issues.push(...verifyHistoricalFlags(report.rows, flagged));
  report.complete = !report.issues.length;
  console.log(JSON.stringify({ revision: inventoryRevision(inventory),
    dirty: Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()),
    generatedAt: new Date().toISOString(), assembly: 'inventory union', inventoryRows: inventory.rows.length, ...report }, null, 2));
  if (!report.complete) process.exitCode = 1;
}
