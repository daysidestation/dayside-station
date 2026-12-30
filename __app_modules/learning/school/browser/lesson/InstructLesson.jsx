import { useRef, useState } from 'react';
import { Button, FormDialog, Select } from '@/lib/ui';
import { ContentCombobox } from '../../../../../__capabilities/content-catalog/browser/picker.mjs';
import { BeatView } from '../../../../../__capabilities/learning/browser/public.mjs';
import { DocumentReader } from '../../../../../__capabilities/playback/browser/reference.mjs';
import { CardFace } from '../Programs/Flashcards/FlashcardProgram.jsx';
import { schoolApi } from '../schoolApi.js';
import { FlashcardPrompt } from '../flashcards/FlashcardRunner.jsx';
import GuidedLesson from '../Programs/GuidedLesson/GuidedLesson.jsx';
import { CheckpointItem } from './CheckpointQuizOverlay.jsx';
import './InstructLesson.scss';

function Reference({ close, presentationHost }) {
  const [kind, setKind] = useState('reader');
  const [id, setId] = useState('');
  const [page, setPage] = useState('1');
  const [show, setShow] = useState(false);
  const [failed, setFailed] = useState(false);
  const [source, item] = id.split(':');
  const valid = /^[a-z][a-z0-9-]*:[a-zA-Z0-9_-]+$/.test(id)
    && (kind === 'video' || (Number.isSafeInteger(+page) && +page > 0));
  return <FormDialog opened onClose={close} title="Lesson reference" size={show ? '100%' : 'md'}>
    <div className="school-reference">
      {!show ? <form onSubmit={event => { event.preventDefault(); if (valid) setShow(true); }}>
        <label>Reference type<Select value={kind} onChange={event => setKind(event.target.value)}>
          <option value="reader">Magazine or book</option>
          <option value="video">Video</option>
        </Select></label>
        <ContentCombobox value="" placeholder="Search the library" allowFreeform={false} logApp="instruct"
          withinPortal={false} onChange={value => setId(value ?? '')} />
        <label>Content ID<input className="ds-input" value={id} placeholder={kind === 'reader' ? 'komga:book-1' : 'plex:123'}
          onChange={event => setId(event.target.value.trim())} /></label>
        {kind === 'reader' && <label>Page<input className="ds-input" type="number" min="1" value={page}
          onChange={event => setPage(event.target.value)} /></label>}
        <Button type="submit" disabled={!valid}>Show reference</Button>
      </form> : <div className="school-reference-viewport" onErrorCapture={() => setFailed(true)}>
        {kind === 'reader' ? <DocumentReader referenceOnly contentId={id} page={Number(page)}
          manifestUrl={'/api/v1/content/manifest/' + source + '/' + item} clear={close} />
          : <BeatView beat={{ id, use: 'video@1', with: { src: '/api/v1/stream/' + id } }} />}
      </div>}
      {failed && <p role="alert">Reference unavailable. Your lesson is still open.</p>}
      {show && presentationHost && <div ref={presentationHost} />}
      <Button onClick={close} variant="secondary">Return to lesson</Button>
    </div>
  </FormDialog>;
}

function Practice({ view: { card, index, total }, name, direct }) {
  const [revealed, reveal] = useState(false);
  if (!card) return <p role="status">No more cards due.</p>;
  return <>
    <p>Card {index + 1} of {total} · {name}’s self-rating</p>
    <FlashcardPrompt card={card}
      renderFace={shown => <CardFace face={shown ? card.back : card.front} resolveAssetUrl={schoolApi.flashcardAssetUrl} />}
      revealed={revealed} onReveal={() => reveal(true)}
      grade={got => direct({ type: 'rate', rating: got ? 'good' : 'again', cardId: card.id })} />
  </>;
}

function Slides({ view, direct, name }) {
  const { beat, index, total, poll, canReveal } = view;
  const asking = beat.use === 'choice@1' && beat.response !== 'none';
  const open = poll?.status === 'open';
  return <>
    <p>Slide {index + 1} of {total}{asking && (view.graded ? ' · Graded question' : ' · Ungraded poll')}</p>
    {open && !poll.count ? <>
      <strong>Record {name}’s answer</strong>
      <CheckpointItem key={beat.id} item={{ id: beat.id, type: 'multiple_choice', prompt: beat.with.prompt, choices: beat.with.options }}
        onSubmit={choice => direct({ type: 'vote', choice: beat.with.options.indexOf(choice) })} />
    </> : <BeatView beat={beat} poll={poll} name={() => name} />}
    {open && poll.count > 0 && <p role="status">Answer recorded. Close the question to see the result.</p>}
    <nav aria-label="Slide controls">
      {asking && !poll && <Button onClick={() => direct({ type: 'open' })}>Open question</Button>}
      {open && <Button onClick={() => direct({ type: 'close' })}>
        {poll.count ? 'Close question' : 'Skip unanswered question'}
      </Button>}
      {canReveal && <Button onClick={() => direct({ type: 'reveal' })}>Reveal answer</Button>}
      {!open && index + 1 < total && <Button onClick={() => direct({ type: 'next' })}>Next slide</Button>}
    </nav>
  </>;
}

export default function InstructLesson({ view, teaching, watching, direct, name, busy, finish, presentationHost, paused }) {
  const [reference, setReference] = useState(false);
  const lesson = useRef();
  if (!view || view.kind === 'unavailable') return <p role="alert">Lesson unavailable. Check the material or resume in School.</p>;
  return <div className="school-instruction">
    <Button variant="secondary" onClick={() => {
      for (const media of lesson.current.querySelectorAll('audio,video')) if (!media.paused) media.pause();
      setReference(true);
    }}>Open reference</Button>
    {!direct && <p className="school-instruction__why" role="status">
      {paused ? 'Lesson paused. Resume it to use these controls.' : 'Watching only. The person directing this lesson has the controls.'}
    </p>}
    {watching && view.kind === 'guided' && <p role="status">Watching · {view.sitting.stage} · Step {view.sitting.revision}</p>}
    {teaching?.preview && <p role="status">Example · {teaching.preview.operation} {String(teaching.preview.value ?? '')}</p>}
    <fieldset ref={lesson} disabled={!direct || busy || reference}>
      {view.kind === 'room' && <Slides {...{ view, direct, name }} />}
      {view.kind === 'cards' && <Practice key={view.card?.id} {...{ view, direct, name }} />}
      {view.kind === 'guided' && <GuidedLesson sitting={view.sitting} direct={command => direct?.(command)} onComplete={finish} />}
    </fieldset>
    {reference && <Reference presentationHost={presentationHost} close={() => setReference(false)} />}
  </div>;
}
