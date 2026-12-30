import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { humanize } from '../../lib/format.js';

function Prompt({ field, question, responses, setResponse }) {
  return (
    <label className="life-ceremony__prompt">
      {question}
      <textarea className="ds-input" value={responses[field] || ''} rows={4} onChange={event => setResponse(field, event.target.value)} />
    </label>
  );
}

function PriorAnswer({ answer }) {
  return answer?.trim() ? <blockquote>{answer}</blockquote> : null;
}

export function SeasonAlignment({ step, content, ...answers }) {
  const { enabled } = useLifeFeatures();
  const values = enabled('values') ? content?.plan?.values ?? [] : [];
  const drifting = values.filter(v => ['drifting', 'reconsidering', 'misaligned'].includes(v.alignment));
  if (step === 0) return <>
    {values.length > 0 && <ul>{values.map(value => (
      <li key={value.id}>
        <strong>{value.name}</strong>
        {value.description && <span className="life-muted"> · {value.description}</span>}
      </li>
    ))}</ul>}
    <Prompt {...answers} field="values" question="What mattered most to you this season? Describe a choice that showed it." />
  </>;
  if (step === 1) return <>
    <PriorAnswer answer={answers.responses.values} />
    {drifting.length > 0 && <ul>{drifting.map(value =>
      <li key={value.id}>{value.name} · {humanize(value.alignment)}</li>)}</ul>}
    <Prompt {...answers} field="drift" question="Where did your time go instead? What got in the way?" />
  </>;
  return <>
    <PriorAnswer answer={answers.responses.drift} />
    <Prompt {...answers} field="realignment" question="What will you make room for next season, and what can wait?" />
    <Prompt {...answers} field="firstStep" question="What will you do first, and when?" />
  </>;
}

export function EraVision({ step, content, ...answers }) {
  const { enabled } = useLifeFeatures();
  const plan = content?.plan;
  const purpose = enabled('purpose') && plan?.purpose?.statement;
  const goals = enabled('goals') ? (plan?.goals ?? []).filter(goal =>
    ['ready', 'committed', 'considered'].includes(goal.state)) : [];
  if (step === 0) return <>
    {purpose && <blockquote>{purpose}</blockquote>}
    <Prompt {...answers} field="purpose" question="What still gives your life meaning? What has changed?" />
  </>;
  if (step === 1) return <>
    <PriorAnswer answer={answers.responses.purpose} />
    {goals.length > 0 && <ul>{goals.map(goal =>
      <li key={goal.id}>{goal.name} · {humanize(goal.state)}</li>)}</ul>}
    <Prompt {...answers} field="direction" question="Which commitments do you want to carry forward, and which can end?" />
  </>;
  return <>
    <PriorAnswer answer={answers.responses.direction} />
    <Prompt {...answers} field="vision" question="Imagine an ordinary day years from now. Where are you, and who is with you?" />
    <Prompt {...answers} field="firstStep" question="What could you start this year to make that day possible?" />
  </>;
}
