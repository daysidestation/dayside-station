// browse/LetterIndex.jsx
// A long library's jump index: its letters, each a link to that letter's
// page. Beside a wide listing it is a column that stays in view and marks the
// letter being read; elsewhere it is a few lines of letters over the list,
// all of them in view, each large enough for a finger.
import React from 'react';
import { PlainButton } from "../shared/PlainButton.jsx";

/**
 * @param {object} props
 * @param {string[]} props.letters   the library's letters, in its order
 * @param {string|null} [props.current]  the letter in view, or the page's own
 * @param {'column'|'lines'} [props.form]
 * @param {(letter: string) => void} props.onOpen
 * @param {(letter: string) => void} [props.onPrefetch]
 */
export function LetterIndex({ letters, current = null, form = 'lines', onOpen, onPrefetch = null }) {
  if (!Array.isArray(letters) || letters.length < 2) return null;
  return (
    <nav className={`browse-letters browse-letters--${form}`} aria-label="Jump to a letter" data-testid="browse-letters">
      {letters.map((letter) => (
        <PlainButton key={letter} className="browse-letters__letter" data-testid={`browse-letter-link-${letter}`}
          aria-label={letter === '#' ? 'Titles that start with a number' : `Titles that start with ${letter}`}
          aria-current={letter === current ? 'true' : undefined}
          onPointerEnter={onPrefetch ? () => onPrefetch(letter) : undefined}
          onFocus={onPrefetch ? () => onPrefetch(letter) : undefined}
          onClick={() => onOpen(letter)}>
          {letter}
        </PlainButton>
      ))}
    </nav>
  );
}

export default LetterIndex;
