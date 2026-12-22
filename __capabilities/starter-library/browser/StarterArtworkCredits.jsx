import StarterCredits from './StarterCredits.jsx';
import './StarterArtworkCredits.css';

export default function StarterArtworkCredits({ item }) {
  if (!item?.credits?.length) return null;
  const { title, subtitle, artist, creator, date, year } = item.metadata ?? {};
  const byline = [artist ?? creator, date ?? year].filter(Boolean).join(' · ');
  return (
    <details className="starter-art-credits">
      <summary>Credits</summary>
      <div className="starter-art-credits__body">
        {title && <strong>{title}</strong>}
        {byline && <p>{byline}</p>}
        {subtitle && subtitle !== byline && <p>{subtitle}</p>}
        <StarterCredits records={item.credits} />
      </div>
    </details>
  );
}
