// browse/LetterIndex.jsx
// A long library's jump index: its letters, each a link to that letter's
// page. Beside a wide listing it is a column that stays in view and marks the
// letter being read; elsewhere it is one button, "A–Z", on the line of the list's
// name, which opens a sheet of letters, all in view, each large enough for a finger.
import React, { useEffect, useState } from 'react';
import { Button } from '@/lib/ui/Button.jsx';
import { Sheet } from '@/lib/ui/Sheet.jsx';
import { PlainButton } from "../shared/PlainButton.jsx";
import { findScrollHost, firstThat, useScrollLook } from "./scrollRows.js";

/**
 * @param {object} props
 * @param {string[]} props.letters   the library's letters, in its order
 * @param {string|null} [props.current]  the letter in view, or the page's own
 * @param {'column'|'sheet'} [props.form]
 * @param {(letter: string) => void} props.onOpen
 * @param {(letter: string) => void} [props.onPrefetch]
 */
export function LetterIndex({ letters, current = null, form = 'column', onOpen, onPrefetch = null }) {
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

/** The words on the button; its shape is as wide (ListingShape). */
export const LETTERS_WORD = 'A–Z';

function LettersButton(index) {
  const [open, setOpen] = useState(false);
  if (!Array.isArray(index.letters) || index.letters.length < 2) return null;
  return (
    <>
      <Button variant="plain" className="browse-letters-open" data-testid="browse-letters-open" aria-label="Jump to a letter" aria-haspopup="dialog"
        aria-expanded={open} onClick={() => setOpen(true)}>{LETTERS_WORD}</Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Jump to a letter">
        <LetterIndex {...index} form="sheet" onOpen={(letter) => { setOpen(false); index.onOpen(letter); }} />
      </Sheet>
    </>
  );
}

/**
 * The index of the page being read: it marks the letter of the first row in view. It follows the
 * scroll by itself, so the rows are not drawn again for it.
 * @param {string|null} props.of  the page's own letter, when it is one
 * @param {Map<string, string>} props.under  the letter each row sits under
 */
export function ReadingLetters({ of, under, rootRef, form, ...index }) {
  const [read, setRead] = useState(null);
  const follows = !of && under.size > 0;
  const look = (host) => {
    const rows = rootRef.current?.querySelectorAll('[data-testid="browse-all"] [data-look-id]') ?? [];
    const box = host.getBoundingClientRect();
    const first = rows[firstThat(rows, (row) => row.top >= box.top)];
    const inView = first && first.getBoundingClientRect().top <= box.bottom;
    setRead(inView ? under.get(first.dataset.lookId) ?? null : null);
  };
  useScrollLook(rootRef, look, follows);
  useEffect(() => {
    const host = follows ? findScrollHost(rootRef.current) : null;
    if (host) look(host);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [follows, under]);
  const Index = form === 'column' ? LetterIndex : LettersButton;
  return <Index {...index} form={form} current={of ?? read} />;
}

export default LetterIndex;
