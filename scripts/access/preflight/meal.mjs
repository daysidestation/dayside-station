import { randomBytes, randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createTelegramRecipients } from '#adapters/messaging/TelegramIdentityAdapter.mjs';
import { createMembershipRuntime } from '#composition/access/memberships.mjs';

const nonce = () => randomBytes(24).toString('hex');
const write = (name, data) => writeFileSync(name, JSON.stringify(data), { mode: 0o600, flag: 'wx' });

export function configureMeal(env) {
  const root = env.HOME;
  const data = env.DAYSIDE_DATA_PATH;
  if (env.NODE_ENV !== 'test' || data !== join(root, 'base/data')) throw Error('Expected isolated meal fixture');
  const file = join(root, 'private', 'meal-provider');
  const fixture = { key: nonce(), secret: nonce(), meal: 'apple ' + nonce(), analysis: 'fruit ' + nonce(),
    botId: String(randomInt(100000, 900000)), sender: randomInt(100000, 900000), message: randomInt(100000, 900000) };
  write(file, fixture);
  mkdirSync(join(data, 'system/auth'), { recursive: true });
  write(join(data, 'system/auth/openai.yml'), { api_key: fixture.key });
  write(join(data, 'system/config/bots.yml'), { nutribot: { telegram: { bot_id: fixture.botId, secret_token: fixture.secret } } });
  env.DAYSIDE_TEST_MEAL_PROVIDER = file;
  env.NODE_OPTIONS = '--import=' + new URL('./meal-provider.mjs', import.meta.url).href;
}

export async function prepareMeal(env) {
  const data = env.DAYSIDE_DATA_PATH;
  const file = env.DAYSIDE_TEST_MEAL_PROVIDER;
  const { secret, meal, analysis, botId, sender, message } = JSON.parse(readFileSync(file, 'utf8'));
  const configService = {
    getDataDir: () => data, getDefaultHouseholdId: () => 'default',
    getAllHouseholdIds: () => ['default', 'east'], householdExists: id => ['default', 'east'].includes(id),
    getHouseholdPath: (path, id) => join(data, id === 'default' ? 'household' : 'household-east', path),
  };
  const dataService = new DataService({ configService });
  const { directory, accounts, delegation } = createMembershipRuntime({ configService, dataService });
  const member = directory.member('east', 'east');
  const { accountId, personId, householdId } = member;
  const subject = { botId, senderId: String(sender), conversationId: String(sender) };
  const link = { ...subject, accountId, personId, householdId };
  const recipients = createTelegramRecipients(() => [link]);
  const proof = recipients.verifyRecipient(recipients.proofFor(subject));
  const credential = accounts.credentialFor(accountId);
  accounts.replaceCredential(accountId, credential.revision, { passwordDigest: credential.passwordDigest, enrollmentId: proof.enrollmentId });
  const state = delegation.snapshot();
  if (!delegation.update(state, state.revision, { id: 'admin' }, {
    integrations: [...(state.integrations ?? []), { householdId, service: 'openai', mode: 'shared' }],
  }).ok) throw Error('Synthetic household integration unavailable');
  const auth = dataService.system.read('config/auth');
  auth.iam.telegramLinks = [link];
  auth.iam.integrationCeilings = { ...auth.iam.integrationCeilings, openai: ['shared'] };
  if (!dataService.system.writeAtomic('config/auth', auth)) throw Error('Synthetic account link unavailable');
  function send(update, token = secret, senderId = sender) {
    return new Promise((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port: 23114, method: 'POST', path: '/api/v1/nutribot/webhook',
        headers: { Host: 'default.test:23114', 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': token },
      }, response => {
        response.resume();
        response.on('end', () => resolve(response.statusCode));
      });
      req.on('error', reject);
      req.setTimeout(10000, () => req.destroy(new Error('Meal request timed out')));
      req.end(JSON.stringify({ update_id: update, message: { message_id: message, from: { id: senderId },
        chat: { type: 'private', id: senderId }, text: meal } }));
    });
  }
  const path = 'nutrition/telegram/' + botId + '-' + sender + '-' + message;
  const lookup = key => dataService.user.readStrictEntry(path, key);
  return async function probe() {
    if (lookup('east').found || lookup('admin').found) return false;
    const bad = await send(1, nonce());
    if (![200, 403].includes(bad) || await send(2, secret, sender + 1) !== 200
        || existsSync(file + '.calls') || lookup('east').found || lookup('admin').found) return false;
    for (const update of [3, 3, 4]) if (await send(update) !== 200) return false;
    const entry = lookup('east');
    if (!entry.found || entry.value.text !== meal || entry.value.analysis !== analysis
        || lookup('admin').found || readFileSync(file + '.calls', 'utf8') !== '1') return false;
    const usage = readdirSync(join(data, 'system/auth/usage')).filter(name => name.endsWith('.yml'));
    const rows = usage.map(name => dataService.system.read('auth/usage/' + name.slice(0, -4)));
    return rows.filter(row => row?.householdId === 'east' && row.service === 'openai').length === 1;
  };
}
