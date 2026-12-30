import { sourceLabel, SourceIcon } from './shared/SourceIcon.jsx';

export function LogTimeline({ summaries = [], sources = [] }) {
  const summarized = new Set(summaries.map(summary => summary.source));
  const entries = [...summaries, ...sources.filter(item => !summarized.has(item.source))];
  if (!entries.length) return <p className="life-muted">No activity to show in this view.</p>;
  return (
    <div className="life-log">
      {entries.map(({ source, text }, i) => (
        <article key={source + i} className="life-record">
          <h3><SourceIcon source={source} size={18} />{sourceLabel(source)}</h3>
          {text ? <p>{text}</p> : <p className="life-muted">No summary available.</p>}
        </article>
      ))}
    </div>
  );
}
