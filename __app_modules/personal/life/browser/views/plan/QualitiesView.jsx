import { Link, useNavigate } from 'react-router-dom';
import { Button as Action, useRetryRegion } from '@/lib/ui';
import { useLifePlan } from '../../hooks/useLifePlan.js';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { LifePage, LoadingState, ErrorState } from '../../components/index.js';
import { humanize } from '../../lib/format.js';
import './Plan.scss';

function Quality({ quality, expanded }) {
  const { enabled } = useLifeFeatures();
  const { principles, shadow, rules, grounded_in: roots } = quality;
  const sources = [
    ...(enabled('beliefs') ? roots?.beliefs ?? [] : []),
    ...(enabled('values') ? roots?.values ?? [] : []),
  ];
  if (!principles?.length && !rules?.length && !shadow && !sources.length) {
    return <p className="life-plan__entry">{quality.name}</p>;
  }
  return (
    <details className="life-plan__entry" open={expanded}>
      <summary><strong>{quality.name}</strong></summary>
      {principles?.length > 0 && <>
        <h3>Principles</h3>
        <ul>{principles.map((p, i) => <li key={i}>{p}</li>)}</ul>
      </>}
      {shadow && <section>
        <h3>Shadow</h3>
        <p>{typeof shadow === 'string' ? shadow : shadow.name}</p>
        {shadow.description && <p className="life-muted">{shadow.description}</p>}
      </section>}
      {rules?.length > 0 && <section className="life-plan__section">
        <h3>Rules</h3>
        {rules.map((rule, i) => <div key={i} className="life-plan__log">
          <p>{rule.trigger}</p>
          <p>{rule.action} <span className="life-plan__note">({rule.effectiveness || 'untested'})</span></p>
        </div>)}
      </section>}
      {sources.length > 0 && <p className="life-plan__note">Grounded in {sources.map(humanize).join(' · ')}</p>}
    </details>
  );
}

export function QualitiesView({ username }) {
  const navigate = useNavigate();
  const { enabled } = useLifeFeatures();
  const { plan, loading, revalidating, error, refetch } = useLifePlan(username);
  const { regionProps, retry } = useRetryRegion(refetch, loading || revalidating);
  const qualities = plan?.qualities || [];
  let content;
  if (loading && !plan) content = <LoadingState />;
  else if (error) content = <ErrorState label="Qualities" error={error} onRetry={retry} />;
  else if (!qualities.length) content = (
    <>
      <p className="life-muted">No qualities in your plan yet. How do you want to act when things get difficult?</p>
      {enabled('coach') && <Action bare className="life-action" onClick={() => navigate('/life/coach')}>Talk to your coach</Action>}
      {!enabled('coach') && enabled('portrait') && <Link className="life-action" to="/life/self">Write a portrait</Link>}
    </>
  );
  else content = qualities.map((q, index) => <Quality key={q.id} quality={q} expanded={index === 0} />);
  return (
    <LifePage title="Qualities" scrollReady={!loading && !error}>
      <section {...regionProps} className="life-plan" aria-label="Qualities results">
        {content}
      </section>
    </LifePage>
  );
}
