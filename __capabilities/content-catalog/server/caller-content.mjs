// Public entry: remembered titles, answered for the current caller. A shared memory reads
// through `unrestricted` and checks each answer through `permitted`. See adapters/CallerContent.mjs.
export { createCallerContent } from './adapters/CallerContent.mjs';
