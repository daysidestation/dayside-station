import {spawn} from 'node:child_process';
/**
 * The Work writer is always Linux and holds its lease with flock, which a Mac lacks. Off Linux these options run the lease
 * holder without the lock, so everything around it is still tested. The tests of the lock itself run on Linux only.
 */
export const writerHost=process.platform==='linux'?{}:{platform:'linux',spawn:(_flock,[,,,command,...args],options)=>spawn(command,args,options)};
