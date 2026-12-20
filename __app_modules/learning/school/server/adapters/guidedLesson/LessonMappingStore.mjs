import { join } from 'node:path';
import { loadYaml, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';

export function lessonMappingStore(config) {
  function file({ learnerId, courseId, lessonId }) {
    if (
      ![learnerId, courseId, lessonId].every((id) => typeof id === 'string' && /^[\w-]{1,128}$/.test(id))
    )
      throw Error('Invalid lesson scope');
    return join(config.getUserDir(learnerId), 'apps', 'school', 'lesson-mappings', courseId, lessonId);
  }
  return {
    read: (input) => loadYaml(file(input)),
    write: (input, value) =>
      saveYamlToPathAtomic(file(input) + '.yml', value, {
        durable: true,
        noRefs: true,
        newFileMode: 0o600,
      }),
  };
}
