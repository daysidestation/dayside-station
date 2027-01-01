import { expect } from 'vitest';
import { appendFileSync } from 'node:fs';
import { basename, join } from 'node:path';

// Only the isolated coverage run collects results. Never persist a full
// report, participant, credential, answer, session ID or queue.
export function recordReplay({activities, status, launch}) {
  const dir = process.env.ACTIVITY_EVIDENCE_DIR;
  if (!dir) return;
  const {testPath,currentTestName} = expect.getState();
  const entries = activities.map(({schema,payload,contexts})=>{
    const {appId,gameId,mode,phase,workId,courseId,collectionId,feedId,sceneId,runtime} = payload;
    const role = contexts?.find(c=>c.schema==='sharedSession')?.payload.role;
    return {schema,appId,gameId,mode,phase,workId,courseId,collectionId,feedId,sceneId,runtime,role};
  });
  if (launch?.phase) entries.push({schema:'status',kind:'startup'});
  if (status?.browserId) entries.push({schema:'status',kind:'browser'});
  if (status?.speaker) entries.push({schema:'status',kind:'speaker'});
  const file = join(dir,basename(testPath)+'.jsonl');
  appendFileSync(file,JSON.stringify({name:currentTestName,entries})+'\n');
}

// A witness names the actual lifecycle and the projected fields that
// distinguish owners sharing one schema. Shared hosts have separate registry
// checks in coverage.test.mjs for their individual launch mappings.
const witnesses = {
  AppContainer:['removes the real embedded launcher',{appId:'keycode'}],
  ScreenGameActivity:['reports the game on this screen',{runtime:'EmulatorJS'}],
  RouteActivity:['samples again after a lost lease',{appId:'notes'}],
  MediaActivity:['reads the LibraryApp local owner',{appId:'media'}],
  DeviceStatePublisher:['browser contract',{appId:'app'}],
  ScreenSessionPublishers:['shares the selected screen session',{appId:'screen'}],
  observePlayers:['shares the selected screen session'],
  PianoActivity:['pianoArt contract',{appId:'piano'}],
  PianoGameHost:['follows registered runs',{gameId:'chess'}],
  ScorePlayer:['uses live keys for unguided Perform'],
  Studio:['pianoArt contract'],
  ExerciseRun:['reports voice and active practice'],
  ArtMode:['keeps visible art during preload'],
  Screensaver:['reports a passive visual',{appId:'screensaver'}],
  CardBattleActivity:['reports a Card Battle victory',{gameId:'card-battle'}],
  ChessPartner:['links the tablet board',{role:'partner'}],
  ChessWatch:['names the live chess game',{sceneId:'chess-watch',role:'host'}],
  AgendaMenuHost:['agenda contract'],
  WorkoutPublisher:['samples while mounted'],
  HubFleetBridge:['external contract'],
  PlayInbox:['keeps native foreground windows'],
  slideshowActivity:['slideshow contract'],
  MusicBehindHost:['reports LibraryApp music',{role:'soundtrack'}],
  MusicBehindLayer:['reports behind playback',{role:'soundtrack'}],
  AudioLayer:['slideshow contract',{role:'soundtrack'}],
  DeviceStartStatusService:['projects startup',{kind:'startup'}],
  GarageSpeakerHealthService:['reports physical speaker garage',{kind:'speaker'}],
  PianoBridgeHealthProbeAdapter:['reports physical speaker piano',{kind:'speaker'}],
  publishActivities:['observes browsing and browser identity',{kind:'browser'}],
  TVMenu:['observes browsing and browser identity',{collectionId:'music'}],
  MenuWidget:['follows the screen menu',{collectionId:'films'}],
  PianoMenu:['follows the screen menu',{collectionId:'piano'}],
  GameGate:['follows the screen menu',{courseId:'piano-game-gate'}],
  WebcamApp:['follows the screen menu',{feedId:'local'}],
  CameraFeed:['follows the screen menu',{feedId:'door'}],
  CameraOverlay:['interrupt contract',{feedId:'door'}],
  ScreenBriefSurface:['replaces a timed clip',{sceneId:'brief'}],
  useCallActivity:['reports call machine transitions',{phase:'connected'}],
  MediaLessonScreen:['learning contract',{phase:'playing'}],
  SupervisionHost:['learning contract'],
  LearningContentReader:['learning contract',{workId:'notes'}],
  PagedReader:['tracks silent readers',{workId:'book'}],
  FlowReader:['tracks silent readers',{workId:'strip'}],
  BookReader:['an open ebook reports its page',{workId:'abs:ebook'}],
  ScriptureSection:['tracks silent readers',{workId:'scripture:42'}],
  ReadalongPlaylistPlayer:['tracks silent readers',{workId:'a'}],
  QuizRunner:['observes quiz, both flashcard runners',{phase:'quiz'}],
  FlashcardRunner:['observes quiz, both flashcard runners',{phase:'flashcards',courseId:'math'}],
  FlashcardProgram:['observes quiz, both flashcard runners',{phase:'flashcards',courseId:'deck'}],
  TypingTutor:['observes quiz, both flashcard runners',{phase:'typing'}],
  GeoQuizRunner:['runs geography and learning probes',{phase:'drill'}],
  LearningProbeRunner:['runs geography and learning probes',{phase:'probe'}],
};

function expectedReplay({owner,id,emitter,schema},games) {
  if (owner==='launcher') return ['publishes each registered app',{appId:id}];
  if (owner==='piano-games' && emitter!=='ScorePlayer') return ['follows registered runs',{gameId:id}];
  if (owner==='party-controller') return [id==='jeopardy'?'agenda contract':'links every controller',
    {role:'controller',[id==='selector'?'mode':'gameId']:id}];
  if (emitter==='PartyGamesApp') {
    const game = games[id].games?.[0] ?? {
      'activity-party-stage':'activity-party', 'polyhedral-dice':'dice', 'household-selector':'selector',
    }[id];
    return game ? ['covers every standalone presenter',
      {role:'host',[schema==='app.running'?'mode':'gameId']:game}] : [];
  }
  if (emitter==='NativeWindows') return ['keeps native foreground windows',
    {'car-actions':{collectionId:'car-actions'},'native-home':{sceneId:'clock'}}[id] ?? {appId:'dayside'}];
  if (emitter==='FleetArcadeGameSessionAnnouncer') return id==='RetroArch'
    ? ['external contract',{runtime:'RetroArch'}] : ['reports '+id+' EmulatorJS',{runtime:'EmulatorJS'}];
  if (emitter==='SchoolActivityHost') return ['distinguishes a school selector',
    schema==='navigation.browse' ? {collectionId:'school:subject'} : {courseId:'school:gratitude',phase:'open'}];
  if (id==='checkpoint') return ['learning contract',{phase:'checkpoint'}];
  if (id==='screensaver') return ['waits for the idle timer'];
  if (id==='visual' && emitter==='slideshowActivity') return ['slideshow contract',{role:'visual'}];
  return witnesses[emitter] ?? [];
}

export function hasReplay(row,frames,games) {
  const [title,fields={}] = expectedReplay(row,games);
  return Boolean(title && frames?.some(({name,entries})=>name.startsWith(title)
    && entries.some(entry=>entry.schema===row.schema
      && Object.entries(fields).every(([key,value])=>entry[key]===value))));
}
