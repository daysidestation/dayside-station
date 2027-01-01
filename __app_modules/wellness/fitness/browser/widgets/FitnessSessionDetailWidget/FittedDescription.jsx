import React, { useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';

/** The text cut after each sentence, longest first. An initial ("J. Doe") ends nothing. */
export function wholeSentences(text) {
  const full = String(text || '').trim();
  const cuts = [full];
  for (const m of full.matchAll(/(?<!\b\p{L})[.!?]["'”’)]*(?=\s+\S)/gu)) cuts.push(full.slice(0, m.index + m[0].length));
  return [full, ...cuts.slice(1).reverse()];
}

/**
 * A video's description over its thumbnail, ending at a full sentence. The CSS clamp is the limit;
 * this drops trailing sentences until the text fits it. A first sentence too long for the space
 * keeps the clamp's ellipsis.
 */
export default function FittedDescription({ text }) {
  const ref = useRef(null);
  const [shown, setShown] = useState(text);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const fit = () => {
      const options = wholeSentences(text);
      const fits = options.find((option) => { el.textContent = option; return el.scrollHeight <= el.clientHeight + 1; });
      const next = fits ?? options[options.length - 1];
      el.textContent = next;
      setShown(next);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el.parentElement);
    return () => observer.disconnect();
  }, [text]);
  return <div className="session-detail__thumb-desc"><span ref={ref}>{shown}</span></div>;
}

FittedDescription.propTypes = { text: PropTypes.string.isRequired };
