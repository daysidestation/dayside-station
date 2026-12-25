import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { FOLLOWING_START_REVEAL_MS, PlayerOverlayLoading } from './PlayerOverlayLoading.jsx';

vi.mock('../lib/playbackLogger.js', () => ({ playbackLog: vi.fn() }));
afterEach(cleanup);

const animation = (props) => render(
  <PlayerOverlayLoading shouldRender isVisible waitingToPlay status="startup" overlayLoggingActive={false} {...props} />,
).container.querySelector('.loading-overlay').style.animation;

describe('the spinner between two items of a queue', () => {
  it('waits before it appears, so a normal cut shows none', () => {
    expect(animation({ followsItem: true })).toContain(`${FOLLOWING_START_REVEAL_MS}ms`);
  });
  it.each([
    ['the first item', { followsItem: false }],
    ['a recovery', { followsItem: true, status: 'recovering' }],
    ['a slow link that says why', { followsItem: true, linkNotice: 'Slow connection' }],
  ])('appears at once for %s', (_name, props) => {
    expect(animation(props)).toBe('');
  });
});
