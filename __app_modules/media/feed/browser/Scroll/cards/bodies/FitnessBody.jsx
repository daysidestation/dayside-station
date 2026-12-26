export default function FitnessBody({ item }) {
  const meta = item.meta || {};
  const activityType = meta.activityType || meta.type || 'Activity';
  const statKeys = ['distance', 'duration', 'avgHR', 'pace', 'elevation', 'calories'];
  const statLabels = {
    distance: 'Distance', duration: 'Duration', avgHR: 'Avg HR',
    pace: 'Pace', elevation: 'Elevation', calories: 'Calories',
  };
  const stats = statKeys
    .filter(k => meta[k] != null)
    .map(k => ({ key: k, value: meta[k], label: statLabels[k] }));

  return (
    <>
      <div className="feed-card-row feed-card-row--top">
        <span className="feed-card-tag feed-card-tag--activity">{activityType}</span>
      </div>
      <h3 className="feed-card-title feed-card-title--spaced">{item.title}</h3>
      {stats.length > 0 && (
        <div className="feed-card-stats feed-card-stats--loose">
          {stats.map(stat => (
            <div key={stat.key} className="feed-card-stat feed-card-stat--big">
              <b>{stat.value}</b>
              <small>{stat.label}</small>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
