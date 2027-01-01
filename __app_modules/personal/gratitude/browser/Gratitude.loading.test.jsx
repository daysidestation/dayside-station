import { expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import Gratitude from './Gratitude.jsx';

vi.mock('@/lib/hooks/useApiResource.js', () => ({ useApiResource: () => ({ loading: true, hasResult: false }) }));

it('reserves both lists until the bootstrap resolves', () => {
  const { container } = render(<Gratitude />);
  for (const side of ['left', 'right']) {
    expect(container.querySelector('.gratitude-' + side + ' .ds-skeleton')).toBeTruthy();
  }
});
