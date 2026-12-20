/**
 * @typedef {object} LessonPorts
 * @property {{list:()=>Promise<object[]>, read: (id:string)=>Promise<object>, append: (id:string, state:object, event:object)=>Promise<boolean>, publication:(id:string, entry:object)=>Promise<object>}} repository
 * @property {()=>Promise<object[]>} [people]
 * @property {(id:string,actor:string,use:string,src:string)=>Promise<boolean>} [owns]
 * @property {(id:string,actor:string,use:string,src:string)=>Promise<void>} [grant]
 * @property {(publication:object)=>Promise<void>} [release]
 * @property {Record<string, (query:string,sourceId?:string,individualVerses?:boolean)=>Promise<Array<{id:string,title:string,material?:object,canStore?:boolean,pinnedId?:string,url?:string}>>>} providers
 * @property {Record<string,boolean>} [snapshotPolicy]
 * @property {(code:string)=>void} [reportFailure]
 * @property {(value:object)=>string} fingerprint Fingerprint of the canonical provider result including rights.
 */
export class LessonError extends Error {
  code = 'lesson_invalid';
  constructor(message, details = []) {
    super(message);
    this.details = details;
  }
}
export class MissingLesson extends LessonError { code = 'lesson_missing'; }
export class RevisionConflict extends LessonError { code = 'lesson_conflict'; }
export class Forbidden extends LessonError { code = 'lesson_forbidden'; }
