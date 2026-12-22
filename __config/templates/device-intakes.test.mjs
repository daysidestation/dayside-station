import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import yaml from 'js-yaml';
import { expect, it, vi } from 'vitest';
import { createSetupTemplates } from '../../__backend/src/1_adapters/setup/SetupTemplates.mjs';
import { createRelayInputPolicy } from '../../__backend/src/5_composition/modules/relayInputs.mjs';
import { normalizeScaleNutribotConfig } from '../../__app_modules/wellness/health/server/scale-config.mjs';
import { createNutritionProviders } from '../../__app_modules/wellness/health/server/nutrition-sheets.mjs';
import { createSheetService } from '../../__capabilities/printable-sheets/server/application/SheetService.mjs';
import { createSpeechModule } from '../../__capabilities/speech/server/composition.mjs';
import { cuesFromConfig } from '../../__app_modules/learning/piano/browser/PianoChessGame/chessCues.js';
import { mergeChessConfig } from '../../__app_modules/games/chess/server/application/ChessConfigService.mjs';
import { resolveOverlayConfig } from '../../__app_modules/games/arcade/server/domain/value-objects/OverlaySessionFields.mjs';
import { normalizePartyGamesSettings } from '../../__app_modules/games/party-games/server/application/usecases/PartyGamesCatalog.mjs';

const templates=createSetupTemplates({root:resolve('__config/templates')});
const roster=['owner','learner','second'].map((username,index)=>({
  username,display_name:username,roles:index?['member']:['owner','admin','member'],birthyear:index?2016:1980,
}));
const config=(app,answers={})=>{
  const output=templates.render({answers,roster,groups:[]});
  expect(output.issues).toEqual([]);
  const entry=templates.inventory().find(item=>item.app===app);
  const file=output.files.find(item=>item.path===entry.path);
  expect(file.optIn).toBe(entry.optIn);
  return yaml.load(file.content);
};
const fresh=createRelayInputPolicy({get:key=>key==='app.relay_inputs'?'opt-in':null});
const legacy=createRelayInputPolicy({});

it.each([
  ['vehicles','VEHICLES'],['scales','SCALES'],['omr-readers','OMR_READERS'],
  ['pressure-mats','PRESSURE_MATS'],['barcode-relay','BARCODE_RELAY'],
])('%s needs explicit consent to receive events on a fresh station', (app,prefix)=>{
  const enabled={[prefix+'_ENABLED']:true};
  const selected=config(app,enabled);
  const consent=config(app,{...enabled,[prefix+'_ACCEPT_INPUT']:true});
  expect(fresh(null)).toBe(false);
  expect(fresh(selected)).toBe(false);
  expect(fresh(consent)).toBe(true);
  expect(fresh({relay_input:'true'})).toBe(false);
  expect(legacy({})).toBe(true);
  expect(legacy(config(app))).toBe(false);
  expect(legacy(consent)).toBe(true);
  expect(JSON.stringify(consent)).not.toMatch(/host|url|token|secret|credential|account/);
});
it('uses the actual nutrition provider for a selected paper size and rejects a disabled sheet',async()=>{
  const scale=normalizeScaleNutribotConfig(config('scales',{SCALES_ENABLED:true,SCALES_MIN_GRAMS:'25'}));
  expect(scale.minGrams).toBe(25);
  const providers=createNutritionProviders({getScaleConfig:()=>scale});
  let settings=config('sheets',{SHEETS_ENABLED:true,SHEETS_PAPER:'a4'});
  const sheets=createSheetService({getConfig:()=>settings,providers,cellKinds:{qr:{}},layoutSheet:()=>({})});
  const sheet=await sheets.build('kitchen-controls');
  expect(sheet.page).toMatchObject({widthPt:595,heightPt:842});
  expect(sheet.blocks[0].items.length).toBeGreaterThan(0);
  settings=config('sheets');
  await expect(sheets.build('kitchen-controls')).rejects.toThrow('unknown sheet');
});
it('requires explicit speech consent and a separate configured provider',()=>{
  const generateSpeechBuffer=vi.fn();
  const deps={clipRoot:join(tmpdir(),'fixture-clips'),spendPath:join(tmpdir(),'fixture-ledger'),logger:{},
    openaiSpeechClient:{isConfigured:()=>true,generateSpeechBuffer}};
  const enabled={SPEECH_ENABLED:true,SPEECH_CLOUD:true};
  const active=config('speech',enabled);
  expect(createSpeechModule({...deps,config:active})).toMatchObject({enabled:true,provider:'openai'});
  expect(createSpeechModule({...deps,config:active,openaiSpeechClient:null}).enabled).toBe(false);
  expect(createSpeechModule({...deps,config:config('speech',{SPEECH_ENABLED:true})}).enabled).toBe(false);
  expect(createSpeechModule({...deps,config:config('speech')}).enabled).toBe(false);
  expect(generateSpeechBuffer).not.toHaveBeenCalled();
});
it('uses the chess cue, arcade overlay and party preferences without pairing a device',()=>{
  const chess=config('chess',{CHESS_ENABLED:true,CHESS_SOUND:true});
  expect(cuesFromConfig(mergeChessConfig(chess,{}))).toMatchObject({showDestinationLabels:true,sound:true});
  expect(cuesFromConfig(mergeChessConfig(chess,{feedback:{sound:false}})).sound).toBe(false);
  expect(cuesFromConfig(config('chess')).sound).toBe(false);
  const overlay=config('arcade-overlay',{ARCADE_OVERLAY_ENABLED:true,ARCADE_OVERLAY_CORNER:'bottom-right'});
  expect(resolveOverlayConfig(overlay)).toMatchObject({anchor:'bottom-right',fields:['timer']});
  expect(resolveOverlayConfig(config('arcade-overlay')).fields).toEqual([]);
  expect(normalizePartyGamesSettings(config('party-games',{PARTY_GAMES_ENABLED:true}))).toMatchObject({
    buzzers:[],presets:[],defaults:{mute:true},ai:{commentary:false,advisoryJudgment:false},
  });
  expect(normalizePartyGamesSettings(config('party-games')).ai.commentary).toBe(false);
});
