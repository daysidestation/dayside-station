import React, { createRef } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PlainButton } from "./PlainButton.jsx";

describe('PlainButton', () => {
  it('is the shared bare button carrying the caller class', () => {
    const ref = createRef();
    const onClick = vi.fn();
    render(<PlainButton ref={ref} className="tile" data-testid="tile" aria-label="Open" onClick={onClick}>x</PlainButton>);
    const button = screen.getByTestId('tile');
    expect(button.tagName).toBe('BUTTON');
    expect(button).toHaveAttribute('type', 'button');
    expect(button.className).toBe('ds-bare media-plain tile');
    expect(ref.current).toBe(button);
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('does not act while disabled or busy', () => {
    const onClick = vi.fn();
    render(<><PlainButton disabled onClick={onClick}>a</PlainButton><PlainButton busy onClick={onClick}>b</PlainButton></>);
    screen.getAllByRole('button').forEach(button => { expect(button).toBeDisabled(); fireEvent.click(button); });
    expect(onClick).not.toHaveBeenCalled();
  });
});
