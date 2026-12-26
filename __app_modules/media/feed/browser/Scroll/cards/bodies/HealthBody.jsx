function StatGrid({ meta }) {
  const stats = [];
  if (meta?.weight?.lbs) stats.push({ label: 'Weight', value: meta.weightText ?? `${meta.weight.lbs} lbs` });
  if (meta?.steps) stats.push({ label: 'Steps', value: meta.steps.toLocaleString() });
  if (meta?.minutes) stats.push({ label: 'Duration', value: `${Math.round(meta.minutes)} min` });
  if (meta?.avgHeartrate) stats.push({ label: 'Avg HR', value: `${Math.round(meta.avgHeartrate)} bpm` });
  if (meta?.nutrition?.calories) stats.push({ label: 'Calories', value: meta.nutrition.calories });
  if (meta?.nutrition?.protein) stats.push({ label: 'Protein', value: `${meta.nutrition.protein}g` });
  if (meta?.tempF != null) stats.push({ label: 'Temp', value: `${meta.tempF}\u00b0F` });
  if (meta?.aqi) stats.push({ label: 'AQI', value: meta.aqi });
  if (stats.length === 0) return null;

  return (
    <div className="feed-card-stats">
      {stats.map(s => (
        <div key={s.label} className="feed-card-stat">
          <small>{s.label}</small>
          <b>{s.value}</b>
        </div>
      ))}
    </div>
  );
}

export default function HealthBody({ item }) {
  const hasStats = item.meta?.weight || item.meta?.steps || item.meta?.minutes
    || item.meta?.avgHeartrate || item.meta?.nutrition;
  return (
    <>
      <h3 className="feed-card-title feed-clamp-2">{item.title}</h3>
      {hasStats ? (
        <StatGrid meta={item.meta} />
      ) : item.body ? (
        <p className="feed-card-text feed-clamp-3">{item.body}</p>
      ) : null}
    </>
  );
}
