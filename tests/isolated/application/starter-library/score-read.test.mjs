import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, realpathSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { xml, plan, digest, asset, signed } from '../../../_fixtures/starter-library/syntheticScore.mjs';
import { createStarterLibraryStation } from '#composition/starterLibrary.mjs';
import { SheetMusicScoreReader } from '../../../../__app_modules/learning/piano/server/adapters/SheetMusicScoreReader.mjs';

const reviewKeys = generateKeyPairSync('ed25519');
function canonical(v) {
 if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
 if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k)+':'+canonical(v[k])).join(',') + '}';
 return JSON.stringify(v);
}
let root;
afterEach(() => { if (root) rmSync(root,{recursive:true,force:true}); });
it.each(['disable', 'withdraw', 'withdraw-plan'])('reads a signed installed score and rejects it after %s', async action => {
 root=mkdtempSync(join(realpathSync(tmpdir()),'sl09-')); for (const d of ['data','media','policy']) mkdirSync(join(root,d));
 const runtime=createStarterLibraryStation({dataRoot:join(root,'data'),mediaRoot:join(root,'media'),release:signed,publicKey:signed.publicKey,reviewPublicKey:reviewKeys.publicKey,policyRoot:join(root,'policy'),artifactOrigin:'https://example.invalid/',artifactFetch:async url=>new Response(url.endsWith('fixture.musicxml') ? xml : plan),freeBytes:()=>1e9});
 await runtime.starterLibraryReady;
 expect(await runtime.starterPacks.installPack('fixture-scores','1',{authorize:async()=>true})).toMatchObject({status:'installed'});
 const history=join(root,'data','personal-practice.json');
 writeFileSync(history, 'synthetic personal practice');
 const reader=new SheetMusicScoreReader({mediaDir:join(root,'media'),installedLibrary:runtime.installedLibrary});
 expect(await reader.read('starter:score/fixture-waltz')).toEqual({xml:xml.toString(),contentSha256:digest});
 if (action === 'disable') await runtime.starterPacks.disablePack('fixture-scores',{authorize:async()=>true});
 else {
  const update={sequence:4,reviewedAt:'2026-12-11',records:[],withdrawnAssetIds:[action === 'withdraw-plan' ? 'fixture-plan-v1' : asset.id],withdrawnHashes:[]};
  const signature=sign(null,Buffer.from(canonical(update)),reviewKeys.privateKey).toString('base64');
  expect(await runtime.reviewUpdates.importReviewBundle(Buffer.from(canonical({...update,signature})))).toMatchObject({accepted:true});
 }
 await expect(reader.read('starter:score/fixture-waltz')).rejects.toMatchObject({code:'SCORE_NOT_FOUND'});
 expect(readFileSync(history,'utf8')).toBe('synthetic personal practice');
});

it('continues reading a personal file score', async () => {
 root=mkdtempSync(join(realpathSync(tmpdir()),'sl09-'));
 mkdirSync(join(root,'docs','sheet-music'),{recursive:true});
 writeFileSync(join(root,'docs','sheet-music','personal.musicxml'),xml);
 const reader=new SheetMusicScoreReader({mediaDir:root});
 expect(await reader.read('files:docs/sheet-music/personal.musicxml')).toEqual({xml:xml.toString(),contentSha256:digest});
});
