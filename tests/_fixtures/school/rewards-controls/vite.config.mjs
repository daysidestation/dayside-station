import { tmpdir } from 'node:os';
import path from 'node:path';
import { schoolRewardsFixture } from '../rewards-vite.mjs';

export default schoolRewardsFixture(path.join(tmpdir(), 'dayside-rewards-controls-vite'));
