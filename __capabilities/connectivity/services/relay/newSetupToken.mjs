/** Makes the token that lets a relay's owner pair a station. Usage: node newSetupToken.mjs FILE. Prints only its digest. */
import { writeFileSync } from 'node:fs';
import { randomId, secretKey } from '../../portable/relay-v1/protocol.mjs';

const [file] = process.argv.slice(2);
if (!file) { console.error('Usage: node newSetupToken.mjs FILE'); process.exit(1); }
const token = randomId(32);
writeFileSync(file, token + '\n', { mode: 0o600, flag: 'wx' });
console.log(await secretKey(token));
