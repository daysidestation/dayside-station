import { cardExcerpt } from '../Scroll/cards/utils.js';

// =========================================================================
// Scroll Body (masonry card)
// =========================================================================

export function YouTubeScrollBody({ item }) {
  const body = cardExcerpt(item.body, item.title);

  return (
    <>
      <h3 style={{
        margin: 0,
        fontSize: '0.95rem',
        fontWeight: 600,
        lineHeight: 1.3,
        color: 'var(--feed-pure-white)',
        wordBreak: 'break-word',
      }}>
        {item.title}
      </h3>
      {body && (
        <p style={{
          margin: '0.25rem 0 0',
          fontSize: '0.8rem',
          color: 'var(--feed-text-3)',
          wordBreak: 'break-word',
          display: '-webkit-box',
          WebkitLineClamp: 2,
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden',
        }}>
          {body}
        </p>
      )}
    </>
  );
}

