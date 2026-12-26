import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useBoxSize } from './useBoxSize.js';

afterEach(() => vi.restoreAllMocks());

function Box({ ready }) {
  const [attach, size] = useBoxSize();
  return ready ? <div ref={attach} data-testid="box">{`${size.width}x${size.height}`}</div> : <p>Loading…</p>;
}

it('measures an element that is drawn after the first render', () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1920);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1080);
  const { rerender } = render(<Box ready={false} />);
  rerender(<Box ready />);
  expect(screen.getByTestId('box').textContent).toBe('1920x1080');
});
