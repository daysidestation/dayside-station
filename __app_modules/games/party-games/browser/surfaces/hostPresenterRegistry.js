import { commandContext } from '../../../../../__capabilities/gaming/portable/rulesets/jeopardy/index.mjs';
import { sendJeopardyCommand } from "../experiences/jeopardy/jeopardyClient.js";
import {
  ActivityHost,
  DiceHost,
  JeopardyHost,
  SelectorHost,
} from "./hostPresenterRegistry.jsx";

// The phone controller's manifest, by stable experience identity (theme and presenter
// IDs are visual metadata and never select host behaviour). Each entry names its
// controller (`Presenter`) and, where the experience needs them, how its commands are
// sent (`sendCommand(sessionId, command, session)`; otherwise the generic rule command)
// and whether the host may restart the game (`restartable`). The controller shell
// reads these and names no experience.
export const PARTY_GAMES_HOST_REGISTRY = Object.freeze({
  jeopardy: Object.freeze({
    Presenter: JeopardyHost,
    restartable: true,
    sendCommand: (sessionId, command, session) => sendJeopardyCommand(sessionId, command, {
      expectedRevision: session?.header?.revision, expectedContext: commandContext(session?.state),
    }),
  }),
  'activity-party': Object.freeze({ Presenter: ActivityHost }),
  charades: Object.freeze({ Presenter: ActivityHost }),
  dice: Object.freeze({ Presenter: DiceHost }),
  selector: Object.freeze({ Presenter: SelectorHost }),
});
