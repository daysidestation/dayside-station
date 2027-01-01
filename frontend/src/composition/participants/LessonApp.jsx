import { useLoadingRegion } from '#frontend/lib/ui/useLoadingRegion.js';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { MediaLessonShape } from '../../../../__app_modules/learning/school/browser/launch-shapes.mjs';
import { LESSON_PARTICIPANT_KEY } from '../../../../__capabilities/learning/portable/participantConsumer.mjs';
import React, { useState, useEffect } from 'react';
import { participantLaunchClient } from './participantLaunchClient.js';
import { LessonItemExperience } from './participantBrowserRegistry.js';
import { itemExperienceProps } from './ItemExperience.js';
import { useIsPreview } from '../../modules/AppContainer/PreviewContext.js';

export default function LessonApp({ itemLaunch, lessonPath, clear }) {
  const preview = useIsPreview();
  if (preview) return <p>Lesson · {lessonPath}</p>;
  if (itemLaunch) return <LessonItemExperience {...itemLaunch} />;
  if (!lessonPath) return <p>No lesson was chosen. Open one from School or a media list.</p>;
  return <DirectLesson key={lessonPath} path={lessonPath} onExit={clear} />;
}

function DirectLesson({ path, onExit }) {
  const [launch, setLaunch] = useState();
  const [attempt, retry] = useState(0);
  const [failed, fail] = useState(false);
  const [requestId] = useState(() => Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'));
  useEffect(() => {
    let active = true;
    async function start() {
      const target = {
        kind: 'app',
        appId: 'lesson',
        path,
        participantConsumer: LESSON_PARTICIPANT_KEY.consumer,
      };
      const input = { action: 'open', target };
      let result = await participantLaunchClient.begin({ ...input, intent: 'open', requestId });
      if (result.kind === 'resume_available')
        result = await participantLaunchClient.resume({ ...input, launchId: result.choices[0].launch_id });
      if (active) setLaunch(itemExperienceProps(result, { onExit }));
    }
    start().catch(() => {
      if (active) fail(true);
    });
    return () => {
      active = false;
    };
  }, [requestId, path, onExit, attempt]);
  const timing = useLoadingRegion('lesson', 'launch', failed ? 'failed' : launch ? 'loaded' : 'loading');
  if (failed) return <>
    <DataSlot timing={timing} name="lesson" outcome="failed" placeholder={MediaLessonShape}
      onRetry={() => { fail(false); retry(n => n + 1); }} />
    <button onClick={onExit}>Return</button>
  </>;
  return launch ? <LessonItemExperience {...launch} /> : <DataSlot timing={timing} name="lesson" outcome="loading" placeholder={MediaLessonShape} role="status" aria-label="Opening lesson" />;
}
