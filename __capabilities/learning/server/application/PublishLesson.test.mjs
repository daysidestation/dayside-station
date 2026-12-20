import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLearning } from '../composition.mjs';

const parent = { id: 'reviewer', roles: ['parent'] };
const lesson = { id: 'seed', objective: 'Grow', author: 'student',
  beats: [{ id: 'a', use: 'text@1', with: { text: 'Plant' } }] };
const reference = { id: 'ref', code: 'SC', query: 'Verse' };
const withRef = (ref, graded = false) => ({ ...lesson, beats: [{ ...lesson.beats[0], graded, references: [ref] }] });
const roots = [];
function directory() {
  const dir = mkdtempSync(join(tmpdir(), 'lessons-'));
  roots.push(dir);
  return dir;
}
afterEach(() => roots.splice(0).forEach(dir => rmSync(dir, { recursive: true })));
const service = (providers = {}, rootDir = directory()) => createLearning({ rootDir, providers }).lessons;

it('serializes competing autosaves and keeps published revisions across restarts', async () => {
  const dir = directory();
  const a = service({}, dir), b = service({}, dir);
  await a.saveDraft(lesson, 0);
  await expect(a.publish('seed', 1, { id: 'student', roles: ['student'] })).rejects.toThrow('Forbidden');
  const first = await a.publish('seed', 1, parent);
  expect(first).toMatchObject({ revision: 1, publisher: parent.id, author: 'student' });
  first.objective = 'tampered';
  const writes = await Promise.allSettled([a,b].map(s => s.saveDraft({ ...lesson, objective: 'New' }, 1)));
  expect(writes.filter(w => w.status === 'rejected')).toHaveLength(1);
  await expect(a.publish('seed', 1, parent)).rejects.toThrow('Stale');
  await b.publish('seed', 2, parent);
  expect((await service({}, dir).getPublished('seed', 1)).objective).toBe('Grow');
  expect((await a.getPublished('seed')).objective).toBe('New');
  expect((await a.history('seed')).map(row => row.revision)).toEqual([1,2]);
  await expect(a.saveDraft({ ...lesson, id: '../escape' }, 0)).rejects.toThrow('Invalid');
});

it('requires approval of a particular edition and the exact material seen in preview', async () => {
  let text = 'Original';
  const api = service({ SC: async () => ['one','two'].map(id => ({ id, title: id, canStore: true, material: { text } })) });
  await api.saveDraft(withRef(reference, true), 0);
  const preview = await api.preview('seed');
  expect(preview.references[0].matches).toHaveLength(2);
  await expect(api.publish('seed', 1, parent)).rejects.toThrow('Review');
  const approved = { ...reference, approval: preview.references[0].matches[1].approval };
  await api.saveDraft(withRef(approved, true), 1);
  text = 'Changed';
  await expect(api.publish('seed', 2, parent)).rejects.toThrow('Review');
  text = 'Original';
  await api.publish('seed', 2, parent);
  text = 'Changed';
  expect((await api.getPublished('seed')).beats[0].references[0]).toMatchObject({
    sourceId: 'two', material: { text: 'Original' }, mode: 'snapshot',
  });
});

it('requires explicit live approval for fuzzy Wikipedia without storage rights and bars grading', async () => {
  const api = service({ WP: async () => [{ id: 'page', title: 'Similar', material: { text: 'restricted' } }] });
  let ref = { ...reference, code: 'WP', optional: true };
  await api.saveDraft(withRef(ref), 0);
  const match = (await api.preview('seed')).references[0].matches[0];
  ref = { ...ref, approval: match.approval };
  await api.saveDraft(withRef(ref), 1);
  await expect(api.publish('seed', 2, parent)).rejects.toThrow('live');
  ref.allowLive = true;
  await api.saveDraft(withRef(ref, true), 2);
  await expect(api.publish('seed', 3, parent)).rejects.toThrow('mutable');
  await api.saveDraft(withRef(ref), 3);
  const published = await api.publish('seed', 4, parent);
  expect(published.beats[0].references[0].mode).toBe('live');
  expect(JSON.stringify(published)).not.toContain('restricted');
});

it('keeps missing optional Plex playable with a reason and blocks required media', async () => {
  const api = service({ PX: async () => [] });
  const ref = { ...reference, code: 'PX', query: '123' };
  await api.saveDraft(withRef(ref), 0);
  await expect(api.publish('seed', 1, parent)).rejects.toThrow('Review');
  await api.saveDraft(withRef({ ...ref, optional: true }), 1);
  expect((await api.publish('seed', 2, parent)).beats[0].references[0].reason).toBeTruthy();
});

it('retains invalid drafts with field diagnostics and never publishes them', async () => {
  const api = service();
  await api.saveDraft({ ...lesson, beats: [{ id: 'q', use: 'choice@1', with: { options: [] } }] }, 0);
  expect((await api.preview('seed')).errors[0].path).toBe('beats[0].with');
  await expect(api.publish('seed', 1, parent)).rejects.toThrow('Invalid');
  await expect(api.getPublished('seed')).rejects.toThrow('not found');
});

it('rejects a concurrent publish when review races a new draft', async () => {
  let duringReview = false;
  const api = service({ SC: async () => {
    if (duringReview) await api.saveDraft(lesson, 2);
    return [{ id: 'v', title: 'Verse', canStore: true, material: { text: 'Exact' } }];
  } });
  await api.saveDraft(withRef(reference), 0);
  const review = await api.preview('seed');
  await api.saveDraft(withRef({ ...reference, approval: review.references[0].matches[0].approval }), 1);
  duringReview = true;
  await expect(api.publish('seed', 2, parent)).rejects.toThrow('Stale');
  expect((await api.getDraft('seed')).revision).toBe(3);
  expect(await api.history('seed')).toEqual([]);
});

it('retains incomplete choices as drafts but rejects blank choices at preview and publication',async()=>{
 const api=service();
 await api.saveDraft({...lesson,beats:[{id:'a',use:'choice@1',with:{options:['Yes','No','']}}]},0);
 expect((await api.preview('seed')).errors).toMatchObject([{path:'beats[0].with'}]);
 await expect(api.publish('seed',1,parent)).rejects.toThrow();
});

it('exposes stable application error codes for the Admin transport',async()=>{
  const api=service();
  await expect(api.getDraft('seed')).rejects.toMatchObject({code:'lesson_missing'});
  await expect(api.saveDraft(lesson,1)).rejects.toMatchObject({code:'lesson_conflict'});
  await expect(api.publish('seed',0,null)).rejects.toMatchObject({code:'lesson_forbidden'});
  await expect(api.getDraft('..')).rejects.toMatchObject({code:'lesson_invalid'});
});

it('keeps a pending scan and old publication while reporting abandoned recordings',async()=>{
 const {orphanedFiles}=await import('../adapters/Retention.mjs');
 const {LessonRepository}=await import('../adapters/LessonRepository.mjs');
 const {createArtwork}=await import('../adapters/Artwork.mjs');
 const root=directory();
 const learning=createLearning({rootDir:root});
 const narration=await learning.cards.voice({pcm:'AAABAA=='});
 await learning.cards.voice({pcm:'AAABAA=='});
 const scan=await createArtwork(join(root,'.scans')).store(Buffer.from('raw'));
 await learning.lessons.saveDraft({...lesson,beats:[{...lesson.beats[0],narration}]},0);
 await learning.lessons.publish('seed',1,parent);
 await learning.lessons.saveDraft({...lesson,pendingCards:[{scan}]},1);
 const repo=new LessonRepository(root);
 expect(await orphanedFiles(root,repo)).toBe(0);
 expect(await orphanedFiles(root,repo,{now:Date.now()+31*86400000})).toBe(1);
});
