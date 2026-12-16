import { DatabaseSync } from 'node:sqlite';
import { ensureDir, getFileStats, resolveRealPathStrict, writeFileExclusive } from '#system/utils/FileIO.mjs';
import { isAbsolute, join } from 'node:path';
import { IAccountFactorRepository } from '#apps/auth/ports/IAccountFactorRepository.mjs';

function requirePrivate(stat) {
  if ((stat.mode & 0o077) || stat.uid !== process.getuid()) throw new Error('Private factor storage required');
}

export class FileAccountFactorRepository extends IAccountFactorRepository {
  #db;
  constructor(directory) {
    super();
    if (!isAbsolute(directory)) throw new Error('Absolute factor directory required');
    ensureDir(directory, { mode:0o700 });
    const parent = getFileStats(directory);
    if (!parent.isDirectory() || resolveRealPathStrict(directory) !== directory) throw new Error('Invalid factor directory');
    requirePrivate(parent);
    const file = join(directory, 'factors.sqlite');
    try {
      writeFileExclusive(file, '', { mode:0o600 });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const stat = getFileStats(file);
    if (resolveRealPathStrict(file) !== file || !stat.isFile() || stat.nlink !== 1) throw new Error('Invalid factor file');
    requirePrivate(stat);
    this.#db = new DatabaseSync(file);
    this.#db.exec(`CREATE TABLE IF NOT EXISTS factors (
      accountId TEXT PRIMARY KEY, version INTEGER NOT NULL, record TEXT NOT NULL,
      claim TEXT UNIQUE, rp TEXT, credential TEXT, UNIQUE(rp,credential)
    ) STRICT`);
  }

  read(accountId) {
    const row = this.#db.prepare('SELECT record, version FROM factors WHERE accountId=?').get(accountId);
    return row ? { ...JSON.parse(row.record), version:row.version } : { version:0, revision:0 };
  }

  consumeClaim(digest) {
    const row = this.#db.prepare('UPDATE factors SET claim=NULL, version=version+1 WHERE claim=? RETURNING accountId,record,version').get(digest);
    if (!row) throw new Error('Invalid claim');
    return { ...JSON.parse(row.record), accountId:row.accountId, version:row.version };
  }

  replace(accountId, version, { claim=null, ...record }) {
    const fields = [JSON.stringify(record), claim, record.factor?.rpId ?? null, record.factor?.id ?? null];
    const result = version === 0
      ? this.#db.prepare('INSERT INTO factors VALUES(?,1,?,?,?,?)').run(accountId,...fields)
      : this.#db.prepare('UPDATE factors SET version=version+1,record=?,claim=?,rp=?,credential=? WHERE accountId=? AND version=?')
        .run(...fields,accountId,version);
    if (result.changes !== 1) throw new Error('Factor state changed');
  }
}
