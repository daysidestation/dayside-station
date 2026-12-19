import Button from "../../../../../../frontend/src/lib/ui/Button.jsx";
import { useRef, useState, useEffect } from 'react';
import { IconVolume, IconCheck, IconRepeat } from '@tabler/icons-react';
import { wordsOf } from './ui.js';

export function TextEntry({
  topic,
  label,
  submit,
  disabled,
  focus,
  numeric,
  button,
  renderField = (field) => field,
}) {
  const [text, set] = useState('');
  const composing = useRef(false);
  const field = useRef();
  useEffect(() => {
    const input = field.current;
    const mark = (e) => {
      composing.current = e.type === 'compositionstart';
    };
    input.addEventListener('compositionstart', mark);
    input.addEventListener('compositionend', mark);
    return () => {
      input.removeEventListener('compositionstart', mark);
      input.removeEventListener('compositionend', mark);
    };
  }, []);
  const send = () => {
    if (!disabled && text.trim() && !composing.current) {
      submit(text);
      set('');
    }
  };
  return (
    <>
      {renderField(
        <input
          ref={field}
          aria-label={label}
          placeholder={label}
          value={text}
          lang={topic.lang}
          autoFocus={focus}
          inputMode={numeric ? 'numeric' : 'text'}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !topic.composing?.(e) && !composing.current) {
              e.preventDefault();
              send();
            }
          }}
        />,
      )}
      <Button bare className="primary" disabled={disabled || !text.trim()} onClick={send}>
        {button}
      </Button>
    </>
  );
}
export function Typed({ view, topic, send, can }) {
  const say = wordsOf(view);
  return (
    <div className="gl-typed">
      <TextEntry
        topic={topic}
        label={say('screen', 'yourAnswer')}
        renderField={(input) => <topic.Prompt view={view} input={input} />}
        disabled={!can('answer')}
        numeric={view.paper === 'count'}
        focus
        submit={(value) => send('answer', value)}
        button={
          <>
            <IconCheck />
            {say('screen', 'check')}
          </>
        }
      />
    </div>
  );
}
export function Choices({ options, can, send }) {
  return (
    <span className="gl-row">
      {options.map((o) => (
        <Button bare disabled={!can('answer')} key={o} onClick={() => send('answer', o)}>
          {o}
        </Button>
      ))}
    </span>
  );
}
export function Construct({ options, can, send, view }) {
  const [tokens, set] = useState([]);
  const say = wordsOf(view);
  return (
    <span className="gl-row">
      <output>{tokens.join(' ')}</output>
      {options.map((o, i) => (
        <Button bare key={i} disabled={!can('answer')} onClick={() => set([...tokens, o])}>
          {o}
        </Button>
      ))}
      <Button bare disabled={!tokens.length} onClick={() => set(tokens.slice(0, -1))}>
        {say('screen', 'undo')}
      </Button>
      <Button bare disabled={!tokens.length || !can('answer')} onClick={() => send('answer', tokens.join(' '))}>
        {say('screen', 'check')}
      </Button>
    </span>
  );
}
export function Picture({ src, alt }) {
  return <img src={src} alt={alt} />;
}
export function Listen({ view, can, listen }) {
  const say = wordsOf(view);
  // Clips tied to a teaching example or passage line play from that row. Runs
  // of one sentence (English and Korean parts) share a label and one button.
  const clips = [];
  for (const c of view.audio ?? []) {
    if (c.example !== undefined || c.line !== undefined) continue;
    const last = clips.at(-1);
    if (last && c.label && last.label === c.label) last.runs.push(c);
    else clips.push({ ...c, runs: [c] });
  }
  const narration = (view.audio ?? []).filter((c) => c.narrate);
  return (
    <div className="gl-row">
      {narration.length > 0 && (
        <Button bare disabled={!can('play')} onClick={() => listen(narration)}>
          <IconRepeat />
          {say('screen', 'repeat')}
        </Button>
      )}
      {clips.map((c) => (
        <Button bare key={c.handle} disabled={!can('play')} onClick={() => listen(c.runs)}>
          <IconVolume />
          {c.label ?? say('screen', 'hearItIn', { voice: view.voices?.[c.lang] ?? c.lang })}
        </Button>
      ))}
    </div>
  );
}

export function Paper(props) {
  const { view, topic, can, send } = props;
  const say = wordsOf(view);
  return (
    <>
      {view.correction && topic.Correction ? (
        <topic.Correction view={view} />
      ) : view.text ? (
        <>
          <p lang={topic.lang} className="gl-answer">
            {view.text}
          </p>
          {view.feedback && (
            <p role="status" className="gl-feedback">
              {view.feedback}
            </p>
          )}
        </>
      ) : (
        <topic.Prompt {...props} />
      )}
      {/* The English for the text to write, so no line shows in the language alone. */}
      {(view.correction || view.text) &&
        view.textEnglish?.map((line) => (
          <p key={line} className="gl-english">
            {line}
          </p>
        ))}
      <Button bare className="primary" disabled={!can('confirm')} onClick={() => send('confirm')}>
        <IconCheck />
        {say('confirms', view.ui?.confirms?.[view.paper] ? view.paper : 'other')}
      </Button>
    </>
  );
}
