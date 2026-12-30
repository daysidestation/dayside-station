// @vitest-environment jsdom
import React from 'react';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Facts } from './Facts.jsx';

describe('a line of facts', () => {
  it('reads as written, each separator with the fact after it', () => {
    const { container } = render(<p><Facts line="Album · A favourite · 47 min"> (new)</Facts></p>);
    expect(container.textContent).toBe('Album · A favourite · 47 min (new)');
    expect([...container.querySelectorAll('.media-fact')].map((fact) => fact.textContent)).toEqual(['Album', ' · A favourite', ' · 47 min']);
  });

  it('one fact is only its words', () => {
    const { container } = render(<p><Facts line="In progress" /></p>);
    expect(container.innerHTML).toBe('<p>In progress</p>');
  });
});
