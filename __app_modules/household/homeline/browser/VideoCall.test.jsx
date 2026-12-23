import React from 'react';
import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const api = vi.hoisted(() => vi.fn(() => new Promise(() => {})));
vi.mock('../../../../frontend/src/lib/api.mjs', async (original) => ({ ...(await original()), DaysideAPI: api }));
import VideoCall from './VideoCall.jsx';

it('says calls open on a household screen, and asks for no call, in a browser that is not one', () => {
  render(<VideoCall />);
  expect(screen.getByText(/Video calls open on a household screen/)).toBeTruthy();
  expect(api).not.toHaveBeenCalled();
});
