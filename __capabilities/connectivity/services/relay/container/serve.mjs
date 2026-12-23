/** The relay in one container. Settings: RELAY_NAME, SETUP_DIGEST, GUEST_ORIGIN, DATA_DIR, PORT, HOST. */
import { startReferenceRelay } from '../referenceRelay.mjs';
import { relaySigner } from '../hosting.mjs';
import { fileStore } from './fileStore.mjs';

const { RELAY_NAME: relay, SETUP_DIGEST: setupDigest, GUEST_ORIGIN: guestOrigin, DATA_DIR = '/data', PORT = '8080', HOST = '0.0.0.0' } = process.env;
if (!relay || !setupDigest) { console.error('Set RELAY_NAME and SETUP_DIGEST.'); process.exit(1); }
const store = fileStore(DATA_DIR);
const server = await startReferenceRelay({ relay, signer: await relaySigner(store), store, setupDigest, guestOrigin, port: Number(PORT), host: HOST });
console.log(JSON.stringify({ event: 'relay.started', port: server.port }));
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close().then(() => process.exit(0)));
