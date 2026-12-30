import React from 'react';
import { capabilities } from '../../../../shared/registration/generated/catalog.mjs';
import {FitnessGameGate} from './components/FitnessGameGate.jsx';
import { getWidgetRegistry } from "../../../../__capabilities/screen-host/browser/public.mjs";

// Auto-register modules into the unified widget registry
import * as FitnessChart from "./widgets/FitnessChart/index.jsx";
import * as CameraViewApp from "./widgets/CameraViewApp/index.jsx";
import * as JumpingJackGame from "./widgets/JumpingJackGame/index.jsx";
import * as ComponentShowcase from "./widgets/ComponentShowcase/index.jsx";
import * as PoseDemo from "./widgets/PoseDemo/index.jsx";
import * as VibrationApp from "./widgets/VibrationApp/index.jsx";
import * as SessionBrowserApp from "./widgets/SessionBrowserApp/index.jsx";
import * as FitnessSessionApp from "./widgets/FitnessSessionApp/index.jsx";
import * as CycleChallengeDemo from "./widgets/CycleChallengeDemo/index.jsx";
import * as CycleGame from "./widgets/CycleGame/index.jsx";
import * as SkylineGlider from "./widgets/SkylineGlider/index.jsx";
import * as SkylineInvaders from "./widgets/SkylineInvaders/index.jsx";
import * as SkylineInvadersSpike from "./widgets/SkylineInvadersSpike/index.jsx";
import * as ReflexBall from "./widgets/ReflexBall/index.jsx";
import * as DancePartyWidget from "./widgets/DancePartyWidget/index.jsx";
import * as FingerprintManager from "./widgets/FingerprintManager/index.jsx";
import * as EmulatorGame from "./widgets/EmulatorGame/index.jsx";
import * as FitnessInstruction from "./widgets/FitnessInstruction/index.jsx";
import * as HardwareManager from './hardware/HardwareManager.jsx';
import { HardwareWidget } from './hardware/HardwareManager.jsx';
import * as Bank from "./widgets/Bank/index.jsx";

// Dashboard widgets (screen-framework compatible, sibling modules)
import FitnessSessionsWidget from "./widgets/FitnessSessionsWidget/index.jsx";
import FitnessWeightWidget from "./widgets/FitnessWeightWidget/index.jsx";
import FitnessNutritionWidget from "./widgets/FitnessNutritionWidget/index.jsx";
import FitnessUpNextWidget from "./widgets/FitnessUpNextWidget/index.jsx";
import FitnessCoachWidget from "./widgets/FitnessCoachWidget/index.jsx";
import FitnessSessionDetailWidget from "./widgets/FitnessSessionDetailWidget/index.jsx";
import FitnessCalendarWidget from "./widgets/FitnessCalendarWidget/index.jsx";
import FitnessLongitudinalWidget from "./widgets/FitnessLongitudinalWidget/index.jsx";
import FitnessSuggestionsWidget from "./widgets/FitnessSuggestionsWidget/index.jsx";
import FitnessMomentumWidget from "./widgets/FitnessMomentum/index.jsx";

import * as sharedShapes from './widgets/shapes.jsx';
import { MomentumShape } from './widgets/FitnessMomentum/index.jsx';
import SessionDetailShape from './widgets/FitnessSessionDetailWidget/SessionDetailSkeleton.jsx';
import { fitnessKeys, aliases as LEGACY_ID_MAP, dashboard, placeholders, widgetLabels } from './generated/fitness.mjs';
import { bindWidgets, installWidgets } from '../../../../frontend/src/composition/generated/widgetGroups.mjs';

export {
  WeightShape, NutritionShape, UpNextShape, CoachShape, SessionsShape, CalendarShape, LongitudinalShape, SuggestionsShape,
} from './widgets/shapes.jsx';
export { MomentumShape } from './widgets/FitnessMomentum/index.jsx';
export { default as SessionDetailShape } from './widgets/FitnessSessionDetailWidget/SessionDetailSkeleton.jsx';
export { HardwareShape, HardwareRowShape } from './hardware/HardwareManager.jsx';
export { ArcadeShape } from '../../../games/emulator/browser/ui/ArcadeShape.jsx';
export {
  FitnessChart,
  CameraViewApp,
  JumpingJackGame,
  ComponentShowcase,
  PoseDemo,
  VibrationApp,
  SessionBrowserApp,
  FitnessSessionApp,
  CycleChallengeDemo,
  CycleGame,
  SkylineGlider,
  SkylineInvaders,
  SkylineInvadersSpike,
  ReflexBall,
  DancePartyWidget,
  FingerprintManager,
  EmulatorGame,
  FitnessInstruction,
  Bank,
  HardwareManager,
  HardwareWidget,
  FitnessSessionsWidget,
  FitnessWeightWidget,
  FitnessNutritionWidget,
  FitnessUpNextWidget,
  FitnessCoachWidget,
  FitnessSessionDetailWidget,
  FitnessCalendarWidget,
  FitnessLongitudinalWidget,
  FitnessSuggestionsWidget,
  FitnessMomentumWidget,
};

const shapes = { ...sharedShapes, MomentumShape, SessionDetailShape, HardwareRowShape: HardwareManager.HardwareRowShape };
const presentations = {
  FitnessChart,
  CameraViewApp,
  JumpingJackGame,
  ComponentShowcase,
  PoseDemo,
  VibrationApp,
  SessionBrowserApp,
  FitnessSessionApp,
  CycleChallengeDemo,
  CycleGame,
  SkylineGlider,
  SkylineInvaders,
  SkylineInvadersSpike,
  ReflexBall,
  DancePartyWidget,
  FingerprintManager,
  EmulatorGame,
  FitnessInstruction,
  Bank,
  HardwareManager,
  HardwareWidget,
  FitnessSessionsWidget,
  FitnessWeightWidget,
  FitnessNutritionWidget,
  FitnessUpNextWidget,
  FitnessCoachWidget,
  FitnessSessionDetailWidget,
  FitnessCalendarWidget,
  FitnessLongitudinalWidget,
  FitnessSuggestionsWidget,
  FitnessMomentumWidget,
};

const directlyGatedGames = new Set(['cycle_game', 'skyline_glider', 'skyline_invaders']);
function gameComponent(mod) {
  const needsSundayGate = (mod.manifest?.category === 'games' || mod.manifest?.id === 'emulator')
    && !directlyGatedGames.has(mod.manifest.id);
  return needsSundayGate
    ? function SundayGatedGame(props) {
      return React.createElement(FitnessGameGate, {moduleId:mod.manifest.id,label:mod.manifest.name,onClose:props.onClose}, React.createElement(mod.default, props));
    } : mod.default;
}

const bindings = [
  ...Object.entries(fitnessKeys).filter(([key]) => !dashboard[key]).map(([key, name]) => {
    const mod = presentations[name];
    const launch = capabilities[key].launch;
    // Legacy session flags share a name with the layout capability array.
    const meta = {
      ...mod.manifest,
      ...(mod.manifest?.requires && { sessionRequirements: mod.manifest.requires }),
      requires: launch.requires,
      optional: launch.optional,
    };
    return [key, gameComponent(mod), meta];
  }),
  ...Object.entries(dashboard).map(([key, name]) => {
    const { requires, optional, inputs, waitsFor } = capabilities[key].widget;
    return [key, presentations[name], { label: widgetLabels[key], requires, optional, dataSources: inputs, waitsFor, placeholder: shapes[placeholders[key]] }];
  }),
];
bindWidgets('fitness', bindings);
const registry = getWidgetRegistry();
installWidgets(registry, 'fitness');

// --- Bridge functions for existing consumers ---
// These accept old manifest IDs (e.g. 'fitness_chart') and resolve
// through the unified widget registry via the legacy ID map.

function resolveKey(moduleId) {
  if (!moduleId) return moduleId;
  if (LEGACY_ID_MAP[moduleId]) return LEGACY_ID_MAP[moduleId];
  // Tolerate hyphen/underscore variance in bare (non-namespaced) ids. Config and
  // manifests use underscores (e.g. `fingerprint_manager`), but a manifest id or a
  // hand-typed deep link may use hyphens (`fingerprint-manager`). Namespaced keys
  // (`fitness:...`) already match the registry directly and fall through unchanged.
  const underscored = moduleId.replace(/-/g, '_');
  if (LEGACY_ID_MAP[underscored]) return LEGACY_ID_MAP[underscored];
  return moduleId;
}

// Dual presentations share one identity. Layouts resolve the widget, launches the applet.
export const getModule = (moduleId) => {
  const key = resolveKey(moduleId);
  return dashboard[key] && fitnessKeys[key] ? presentations[fitnessKeys[key]].default : registry.get(key);
};

export const getModuleManifest = (moduleId) => {
  const key = resolveKey(moduleId);
  return dashboard[key] && fitnessKeys[key] ? presentations[fitnessKeys[key]].manifest : registry.getMeta(key);
};

export const listModules = () =>
  registry.list('fitness').map((key) => {
    const meta = registry.getMeta(key);
    return { id: meta?.id || key, ...meta };
  });
