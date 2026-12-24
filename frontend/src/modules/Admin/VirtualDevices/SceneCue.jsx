import React from 'react';
import { Button } from '../../../lib/ui/Button.jsx';

/** Where a running scene is: what the people do now, and the button that goes on. */
export function SceneCue({ run, scene, onNext }) {
  const total = scene.cues.length;
  const cue = scene.cues[run.cue];
  return (
    <div className="vd-cue">
      <div role="status">
        <small>{cue ? `Step ${run.cue + 1} of ${total}` : 'The end'}</small>
        <p>{cue ? cue.do : scene.ends || 'That was the last step.'}</p>
      </div>
      {cue && <Button variant="primary" className="vd-button vd-cue__next" onClick={() => onNext(run.id, run.cue)}>Next: {cue.press}</Button>}
    </div>
  );
}
