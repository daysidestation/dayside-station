import { recordingDisplayPage, recordingDisplayScript, recordingDisplayStyle } from '../browser/recording-display.mjs';
import { createRecordingControlRouter, createRecordingDisplayRouter, createRecordingOperatorRouter } from './api/recordingRouters.mjs';

/** Routers for a recording runtime. The host decides where, and whether, to mount them. */
export function createRecordingHttp({ runtime, instanceId, screenId, authorizeOperator }) {
  return Object.freeze({
    operator: createRecordingOperatorRouter({ runtime, authorizeOperator }),
    control: createRecordingControlRouter({ runtime }),
    display: createRecordingDisplayRouter({ runtime, instanceId, screenId, assets: {
      page: recordingDisplayPage, script: recordingDisplayScript, style: recordingDisplayStyle,
    } }),
  });
}
