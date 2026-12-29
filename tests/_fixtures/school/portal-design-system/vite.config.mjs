import { tmpdir } from 'node:os';
import path from 'node:path';
import { schoolRewardsFixture } from '../rewards-vite.mjs';

export default schoolRewardsFixture(path.join(tmpdir(), 'dayside-portal-design-system-vite'));
