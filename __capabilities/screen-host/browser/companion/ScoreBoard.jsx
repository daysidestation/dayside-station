/**
 * The scores of a game several teams play, from its activity: `scores` in seat order, `turn` "Team 2". A game never says
 * who is in a team. With one score or none there is no board.
 */
export function scoresOf({ schema, payload }) {
  const { scores, turn } = payload ?? {};
  if (schema !== 'game.session' || !Array.isArray(scores) || scores.length < 2) return null;
  const best = Math.max(...scores);
  const leaders = scores.filter(score => score === best).length;
  return scores.map((score, index) => {
    const name = `Team ${index + 1}`;
    return { name, score, turn: turn === name, leads: score === best && leaders < scores.length };
  });
}

export function ScoreBoard({ teams }) {
  return (
    <ol className={`companion-score${teams.length > 4 ? ' companion-score--many' : ''}`} aria-label="Scores">
      {teams.map(({ name, score, turn, leads }) => (
        <li key={name} data-turn={turn || undefined} data-leads={leads || undefined}>
          <span className="companion-score__name">{name}{turn && <small>Playing now</small>}</span>
          <span className="companion-score__points">{score.toLocaleString('en-US')}</span>
        </li>
      ))}
    </ol>
  );
}
