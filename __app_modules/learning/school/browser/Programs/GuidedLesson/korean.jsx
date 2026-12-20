import { wordsOf } from './ui.js';

function Prompt({ view, input }) {
  const say = wordsOf(view);
  const parts =
    view.prompt?.flatMap((p) =>
      typeof p === 'string' ? p.split(/(_{2,})/).map((s) => (/^_+$/.test(s) ? { field: true } : s)) : p,
    ) ?? [];
  const slot = parts.findIndex((p) => p?.field);
  return (
    <>
      {view.feedback && (
        <p role="status" className="gl-feedback">
          {view.feedback}
        </p>
      )}
      {view.gloss && <p>{view.gloss}</p>}
      <div className="gl-prompt" lang="ko">
        {parts.map((p, i) =>
          typeof p === 'string' ? (
            <span key={i}>{p}</span>
          ) : i === slot && !view.response?.with?.options ? (
            <span key={i}>{input}</span>
          ) : (
            <span key={i}>___</span>
          ),
        )}
        {(slot === -1 || view.response?.with?.options) && input}
      </div>
      {view.lines > 0 && <p>{say('screen', 'countLines', { lines: view.lines })}</p>}
    </>
  );
}
function Feedback({ view }) {
  const say = wordsOf(view);
  return (
    <>
      {view.cue && <strong>{view.cue}</strong>}
      {view.explanation && <p>{view.explanation}</p>}
      {view.reveal && (
        <p className="gl-reveal">
          {say('screen', 'revealLead')} <b lang="ko">{view.reveal}</b>
          {say('screen', 'revealTail')}
        </p>
      )}
      {view.example && (
        <blockquote>
          <b lang="ko">{view.example.ko}</b>
          <br />
          {view.example.gloss}
        </blockquote>
      )}
    </>
  );
}
// Right with a slip, or credit for trying: the line the server chose
// ("Right!", "Good try!", "Nice try!") and the printed wording to write.
function Correction({ view }) {
  return (
    <p className="gl-answer gl-correction">
      {view.correctionLead} <b lang="ko">{view.correction}</b>
    </p>
  );
}
export const korean = {
  Prompt,
  Correction,
  Feedback,
  defaultResponse: 'typed@1',
  lang: 'ko',
  composing: (e) => e.nativeEvent.isComposing || e.keyCode === 229,
};
