import { createHash } from 'node:crypto';
import { fixture } from './catalogFixture.mjs';

// Separately authored synthetic notes and passage; unrelated to the pending score proposal.
export const scoreId = 'starter:score/fixture-waltz';
export const xml = Buffer.from('<?xml version="1.0"?><score-partwise version="3.1"><work><work-title>Fixture Waltz</work-title></work><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>1</beats><beat-type>4</beat-type></time></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note></measure></part></score-partwise>');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const digest = hash(xml);
export const plan = Buffer.from(JSON.stringify({scoreId,contentSha256:digest,segments:[{id:'opening',start:0,end:0}]}));
export const asset = {id:'fixture-score-v1',editionId:'fixture-score-edition-v1',path:'fixture.musicxml',role:'score',mime:'application/vnd.recordare.musicxml+xml',bytes:xml.length,sha256:digest,children:['fixture-plan-v1']};
export const practice = {id:'fixture-plan-v1',editionId:'fixture-plan-edition-v1',path:'fixture.json',role:'practice',mime:'application/json',bytes:plan.length,sha256:hash(plan),children:[]};
const records = [asset,practice].map(a => ({...fixture.completeReview.records[2],assetId:a.id,editionId:a.editionId,sha256:a.sha256,creator:'Synthetic score author',attribution:'Synthetic score author',grantEvidence:'Synthetic score author grants CC BY 4.0 for this fixture'}));
export const signed = fixture.signFixture({value:{...fixture.catalog,packs:[{id:'fixture-scores',version:'1',category:'sheet-music',bytes:xml.length+plan.length,requires:[],items:[{id:'fixture-waltz',alias:scoreId,kind:'score',reader:'sheet-music',readerVersion:'1',assets:[asset,practice]}]}]},review:{...fixture.completeReview,records}});
export const publicItem = {id:scoreId,kind:'score',packId:'fixture-scores',version:'1',reader:'sheet-music',readerVersion:'1',assets:[asset,practice],credits:records};

// A distinct signed review and manifest for each synthetic passage variant.
export function signedScoreVariant(segments) {
 const revisedPlan = {scoreId, contentSha256:digest, segments};
 const bytes = Buffer.from(JSON.stringify(revisedPlan));
 const revisedPractice = {...practice, bytes:bytes.length, sha256:hash(bytes)};
 const revisedRecord = {...records[1], sha256:revisedPractice.sha256};
 const release = fixture.signFixture({value:{...fixture.catalog,packs:[{id:'fixture-scores',version:'1',category:'sheet-music',bytes:xml.length+bytes.length,requires:[],items:[{id:'fixture-waltz',alias:scoreId,kind:'score',reader:'sheet-music',readerVersion:'1',assets:[asset,revisedPractice]}]}]},review:{...fixture.completeReview,records:[records[0],revisedRecord]}});
 return {plan:revisedPlan, release};
}
