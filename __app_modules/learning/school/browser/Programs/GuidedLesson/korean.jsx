function Prompt({ view, input }) {
  const parts =
    view.prompt?.flatMap((p) =>
      typeof p === 'string' ? p.split(/(_{2,})/).map((s) => (/^_+$/.test(s) ? { field: true } : s)) : p,
    ) ?? [];
  const slot = parts.findIndex((p) => p?.field);
  return (
    <>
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
      {view.lines > 0 && <p>Check all {view.lines} lines, then enter the total.</p>}
    </>
  );
}
const feedback = {
  unsure: "I couldn't check that one. Type just the words for the blank.",
  printed: 'Type only what goes in the blank. Leave out the printed words.',
  near: 'Almost there. Check the spelling.',
  personal: 'Write your own idea in Korean.',
  recount: 'Count one line at a time. Include words with a particle attached.',
  form: 'Read the sentence again. Which form fits here?',
  empty: 'Fill in the blank first.',
};
function Feedback({ view }) {
  return (
    <>
      {view.mistake && (
        <p className="gl-note">{feedback[view.mistake] ?? 'Take another look at the prompt.'}</p>
      )}
      {view.cue && <strong>{view.cue}</strong>}
      {view.explanation && <p>{view.explanation}</p>}
      {view.reveal && (
        <p className="gl-reveal">
          The answer is <b lang="ko">{view.reveal}</b>. Type it, then write it in your book.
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
// Right with a slip (spacing, spelling, 받침): it counted, and the book gets
// the printed spelling.
function Correction({ view }) {
  return (
    <p className="gl-answer gl-correction">
      Right! In your book write: <b lang="ko">{view.correction}</b>
    </p>
  );
}
export const korean = {
  Prompt,
  Correction,
  title: (view) => (view.paper === 'count' && view.stage === 'target' ? 'Count the word' : undefined),
  Feedback,
  defaultResponse: 'typed@1',
  lang: 'ko',
  voices: { en: 'English', ko: 'Korean' },
  composing: (e) => e.nativeEvent.isComposing || e.keyCode === 229,
};
