import {DraftMedia} from './DraftAssets.jsx';
import React, { useState, useEffect } from 'react';
import { BeatView } from './BeatView.jsx';
import { parseCard } from '../portable/cards.mjs';
import { audienceBeat } from '../portable/lesson.mjs';

export function CardReview({ client, card, beats, change, discard, accept }) {
  const [image, setImage] = useState('');
  const [failed, setFailed] = useState(false);
  const [checked, setChecked] = useState(false);
  const [replace, setReplace] = useState(false);
  const [art, setArt] = useState(false);
  const [end, setEnd] = useState(75);
  const [position, setPosition] = useState('');
  useEffect(() => {
    let live = true;
    client.view({ scan: card.scan }).then(
      (data) => {
        if (live) setImage(data);
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [client, card.scan]);
  const existing = beats.find((b) => b?.id === card.id);
  const locked = /^\s*POLL\b|\bKEY\b/im.test(card.text);
  const moving = existing && !replace;
  const useArt = art && !locked && !moving;
  let beat, error;
  try {
    beat = moving ? existing : parseCard(card, useArt ? '/preview' : null);
  } catch (e) {
    error = e.message;
  }
  return (
    <fieldset>
      <legend>Card {card.number} · Private review</legend>
      {failed && <p role="alert">Cannot open the scan. Reopen Lessons or retake this card.</p>}
      {image && (
        <img src={image} style={{ width: '100%', maxWidth: 640 }} alt="Private full scan" />
      )}
      <button onClick={discard}>Discard card for retake</button>
      {existing && (
        <>
          <p>
            Duplicate marked card. Move the existing slide with its edits, or replace its content
            and references. Both keep narration.
          </p>
          <label>
            <input
              type="checkbox"
              checked={replace}
              onChange={(e) => {
                setChecked(false);
                setReplace(e.target.checked);
                setPosition('');
              }}
            />{' '}
            Replace this slide with the retake
          </label>
        </>
      )}
      {!moving && (
        <>
          <label>
            Transcription
            <textarea
              rows={6}
              value={card.text}
              onChange={(e) => {
                setChecked(false);
                change({ text: e.target.value });
              }}
            />
          </label>
          <small>
            Correct every line. For a question write POLL and a prompt, then A. and B. choices on
            separate lines, then KEY B if needed. Add SC, WP or PX and a reference on its own line.
          </small>
          {!locked && (
            <label>
              <input
                type="checkbox"
                checked={art}
                onChange={(e) => {
                  setChecked(false);
                  setArt(e.target.checked);
                }}
              />{' '}
              Keep drawing
            </label>
          )}
          {useArt && (
            <>
              <label>
                Keep top {end}%
                <input
                  type="range"
                  min="10"
                  max="100"
                  value={end}
                  onChange={(e) => {
                    setEnd(+e.target.value);
                    setChecked(false);
                  }}
                />
              </label>
              <strong>Audience preview</strong>
              {image && (
                <img
                  alt={card.alt || 'Proposed audience crop'}
                  src={image}
                  style={{
                    width: '100%',
                    maxWidth: 640,
                    clipPath: 'inset(0 0 ' + (100 - end) + '% 0)',
                  }}
                />
              )}
              <label>
                Audience image description
                <textarea
                  value={card.alt ?? ''}
                  onChange={(e) => {
                    setChecked(false);
                    change({ alt: e.target.value });
                  }}
                />
              </label>
            </>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {beat && (
        <>
          {!useArt && (
            <>
              <strong>Audience preview</strong>
              <div className="lr-stage">
                <BeatView beat={audienceBeat(beat)} />
              </div>
              {moving && beat.use === 'image@1' && <p>Image description · {beat.with.alt}</p>}
            </>
          )}
          {existing && replace && existing.narration && <DraftMedia as="audio" controls src={existing.narration} />}
          {beat.answerKey !== undefined && (
            <small>Private answer · {beat.with.options[beat.answerKey]}</small>
          )}
          <label>
            Slide position
            <select value={position} onChange={(e) => setPosition(e.target.value)}>
              <option value="">{existing && replace ? 'Current position' : 'Last'}</option>
              {existing && replace && <option value={beats.length - 1}>Last</option>}
              {beats
                .filter((b) => b !== existing)
                .map((b, i) => (
                  <option key={i} value={i}>
                    {i + 1}
                  </option>
                ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />{' '}
            I checked the audience view, including image descriptions and recordings. No private
            notes or key are visible or audible.
          </label>
          <button
            className="le-primary"
            disabled={!checked || !image}
            onClick={() =>
              accept({
                mode: moving ? 'move' : existing ? 'replace' : 'add',
                index: position === '' ? undefined : +position,
                end: useArt ? end : null,
              })
            }
          >
            {moving ? 'Move existing slide' : existing ? 'Replace slide' : 'Add slide'}
          </button>
        </>
      )}
    </fieldset>
  );
}
