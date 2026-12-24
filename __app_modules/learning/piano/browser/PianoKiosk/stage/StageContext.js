import { createContext, useContext, useEffect } from 'react';
import { REST_VIEW } from './stageState.js';

/** Outside the kiosk's StageProvider (an isolated test) there is no stage: nothing runs, nothing is held. */
const NO_STAGE = Object.freeze({
  view: REST_VIEW, title: null, backdrop: null, commandSeq: 0, onStage: false, scoreId: null, held: false,
  run: () => undefined, mounted: () => {}, scoreLoaded: () => {}, toRest: () => {}, refuseSong: () => {}, speakerLost: () => {},
});

export const StageContext = createContext(NO_STAGE);

export const useStage = () => useContext(StageContext);

/** Placed beside a view: says it is on screen, which is what answers the command that asked for it. */
export function StageMounted({ token }) {
  const { mounted } = useStage();
  useEffect(() => { if (token) mounted(token); }, [token, mounted]);
  return null;
}
