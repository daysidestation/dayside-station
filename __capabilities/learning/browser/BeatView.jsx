import {DraftMedia} from './DraftAssets.jsx';
import React from 'react';
import { modules, resolveModule } from '../portable/registry.mjs';
import './room.scss';

export const buttons = ['A', 'B', 'X', 'Y'];

function Choices({ inputs: { options, prompt }, poll, onVote, name }) {
  return (
    <>
      {prompt && <h2>{prompt}</h2>}
      <div className="lr-grid">
        {options.map((option, i) => (
          <button
            key={i}
            disabled={!onVote}
            onClick={() => onVote(i)}
            className={poll?.answerKey === i ? 'lr-correct' : ''}
          >
            <b>{buttons[i] ?? i + 1}</b> {option}
            {poll?.totals && (
              <strong>
                {' '}
                · {poll.totals[i]} {poll.answerKey === i ? '✓' : ''}
              </strong>
            )}
            {poll?.results && (
              <small>
                {poll.results
                  .filter((r) => r.choice === i)
                  .map((r) => name(r.participantId))
                  .join(', ')}
              </small>
            )}
          </button>
        ))}
      </div>
    </>
  );
}

function Media({ inputs, kind: Tag, autoPlay }) {
  return (
    <>
      <Tag src={inputs.src} controls playsInline autoPlay={autoPlay} />
      {inputs.transcript && <p>{inputs.transcript}</p>}
    </>
  );
}
const renderers = {
  'choice@1': Choices,
  'text@1': ({ inputs }) => <p>{inputs.text}</p>,
  'image@1': ({ inputs }) => <DraftMedia as="img" src={inputs.src} alt={inputs.alt} />,
  'paper@1': () => <p>Continue on paper</p>,
  'reveal@1': ({ inputs }) => <p>✦ {inputs.text}</p>,
  'audio@1': (props) => <Media {...props} kind="audio" />,
  'video@1': (props) => <Media {...props} kind="video" />,
};

export const beatRegistry = Object.freeze(
  Object.fromEntries(
    Object.entries(renderers).map(([key, Component]) => [key, { ...modules[key], Component }]),
  ),
);

export function BeatView({
  beat,
  poll,
  onVote,
  name = (id) => id,
  registry = beatRegistry,
  autoPlay = false,
}) {
  const Component = resolveModule(beat?.use, beat?.with, registry)?.Component;
  return (
    <article
      key={beat?.id}
      className="lr-beat"
      onPlayCapture={(event) => {
        for (const media of event.currentTarget.querySelectorAll('video,audio')) {
          if (media !== event.target && !media.paused) media.pause();
        }
      }}
    >
      {Component ? (
        <Component
          autoPlay={autoPlay && !beat.narration}
          inputs={beat.with ?? {}}
          poll={poll}
          onVote={onVote}
          name={name}
        />
      ) : (
        <p>Check the slide content</p>
      )}
      {beat?.narration && (
        <DraftMedia as="audio" data-narration controls src={beat.narration} autoPlay={autoPlay} />
      )}
    </article>
  );
}
