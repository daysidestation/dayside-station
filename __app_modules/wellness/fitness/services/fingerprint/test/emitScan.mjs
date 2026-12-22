import { signScan } from '../src/signScan.mjs';

const message = { topic: 'biometric.scan', modality: 'fingerprint', matched: true, uuid: 'stored-template' };
const signed = signScan(message, { secret: 's'.repeat(48), now: () => 100000 });
process.stdout.write(JSON.stringify(signed));
