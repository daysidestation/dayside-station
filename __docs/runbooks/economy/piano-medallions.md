# Migrate sheet music medallions

A medallion records a certification in sheet music. It never credits the silver or gold wallet.
The contest activities are `medallions-bronze`, `medallions-silver` and `medallions-gold`.

1. Back up the piano logs and check the current earn rules. If they reference
   `coins-bronze`, `coins-silver` or `coins-gold`, replace those activity names at
   cutover. Preserve existing rule IDs and payment references so retries stay idempotent.
2. Deploy the medallion store. On first access it validates each old log, writes
   `medallion-log.yml` with schema `piano.medallion-log/v1`, compares the complete
   parsed records and archives the original as `coin-log.yml.pre-medallions`.
   A pending coaching take carries its original evidence through recovery.
3. To migrate inactive players too, run this from the deployed app root with the
   data directory as the argument.

```sh
node --input-type=module - data <<'JS'
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { migrateMedallionLog } from './__app_modules/learning/piano/server/adapters/persistence/YamlPianoMedallionLogStore.mjs';
const users = join(process.argv[2], 'users');
for (const entry of readdirSync(users, { withFileTypes: true })) {
  if (entry.isDirectory()) migrateMedallionLog(join(users, entry.name, 'apps', 'piano'));
}
JS
```

4. Compare the archived entries, including undated certifications, with the start
   of each new log. Confirm the entry counts and levels. If the two files diverge,
   keep both and reconcile before retrying. For rollback, pause writes, preserve
   the current medallion log, and convert its schema back to `piano.coin-log/v1`
   in `coin-log.yml`. Restoring only the archive loses later performances.
