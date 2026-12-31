// @vitest-environment jsdom
import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { CallVideo } from './parts.jsx';

afterEach(cleanup);

it('renders camera video in the call-video container', () => {
  const view = render(<CallVideo label="Caller" />);
  expect(view.container.querySelector('.call-video video')).toHaveAttribute('aria-label', 'Caller');
});
