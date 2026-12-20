import { isAbsolute } from 'node:path';
import { LessonRepository } from './adapters/LessonRepository.mjs';
import { orphanedFiles } from './adapters/Retention.mjs';

const [root, flag] = process.argv.slice(2);
if (!root || !isAbsolute(root) || (flag && flag !== '--remove'))
  throw Error('Supply an absolute household learning directory and optional --remove');
const remove = flag === '--remove';
const count = await orphanedFiles(root, new LessonRepository(root), { remove });
console.log(count, remove ? 'unused attachments removed' : 'unused attachments eligible for removal');
