// @vitest-environment dayside-dom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import {
  PREVIEW_FRAME_NAME, inPreviewFrame, isDesktopBrowser, isScreenPreview, makeReadOnly, previewConfig, previewScale, previewVerdict,
} from './screenPreview.js';
import { ScreenPreviewFrame } from './ScreenPreviewFrame.jsx';
import { lockTouchZoom } from './touchZoom.js';

const TV = 'Mozilla/5.0 (Linux; Android 11; Example TV Build/X; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/159.0.0.0 Mobile Safari/537.36 DaysideKiosk/1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64; rv:151.0) Gecko/20100101 Firefox/151.0';
const PHONE = 'Mozilla/5.0 (Linux; Android 16; Phone) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36';
const resolution = { width: 960, height: 540 };
const screen = { screen: 'den', desktop: 'preview', resolution };

afterEach(cleanup);

describe('who sees a preview', () => {
  it('a desktop browser does; the display, a phone and an unknown client do not', () => {
    expect(isScreenPreview(screen, MAC)).toBe(true);
    expect(isScreenPreview(screen, LINUX)).toBe(true);
    for (const ua of [TV, PHONE, '', undefined, 'Something/1.0']) expect(isScreenPreview(screen, ua)).toBe(false);
  });
  it('only a screen that asks for it, with a size to draw', () => {
    expect(isScreenPreview({ screen: 'den', resolution }, MAC)).toBe(false);
    expect(isScreenPreview({ screen: 'den', desktop: 'preview' }, MAC)).toBe(false);
    expect(isScreenPreview(null, MAC)).toBe(false);
  });
  it('a kiosk that claims a desktop system is still a kiosk', () => {
    expect(isDesktopBrowser(`${LINUX} DaysideKiosk/1`)).toBe(false);
  });
  it('knows the frame by its name, and only inside a parent', () => {
    const parent = {};
    expect(inPreviewFrame({ name: PREVIEW_FRAME_NAME, parent })).toBe(true);
    const top = { name: PREVIEW_FRAME_NAME };
    top.parent = top;
    expect(inPreviewFrame(top)).toBe(false);
    expect(inPreviewFrame({ name: '', parent })).toBe(false);
  });
});

describe('previewConfig', () => {
  const config = {
    ...screen,
    room: 'den',
    websocket: { commands: true, publishState: true, guardrails: { device: 'den-tv' } },
    layout: { children: [{ widget: 'menu', props: { source: 'Main' } }, { children: [{ widget: 'reading', props: { location: 'den' } }] }] },
  };
  it('has no device, no commands, no reports and no room sessions', () => {
    const out = previewConfig(config);
    expect(out.websocket).toEqual({ commands: false, publishState: false, guardrails: { device: null } });
    expect(out.room).toBeNull();
    expect(out.layout).toEqual({ children: [config.layout.children[0], { children: [] }] });
  });
  it('leaves the served config alone', () => {
    const before = structuredClone(config);
    previewConfig(config);
    expect(config).toEqual(before);
  });
});

describe('read-only requests', () => {
  it('reads and questions go, records are dropped, everything else is refused', () => {
    expect(previewVerdict('GET', '/api/v1/list/menu/main')).toBe('send');
    expect(previewVerdict('POST', '/api/v1/media-source/check')).toBe('send');
    expect(previewVerdict('POST', '/api/v1/play/log')).toBe('drop');
    expect(previewVerdict('POST', '/api/v1/trigger/side-effect')).toBe('drop');
    expect(previewVerdict('POST', '/api/v1/launch')).toBe('refuse');
    expect(previewVerdict('PUT', '/api/v1/anything/new')).toBe('refuse');
  });
  it('wraps fetch for strings, URLs and Request objects, and can be undone', async () => {
    const send = vi.fn(async () => new Response('{}'));
    const win = { fetch: send, location: { href: 'https://station.example/screen/den', origin: 'https://station.example' } };
    const onBlocked = vi.fn();
    const undo = makeReadOnly(win, { onBlocked });
    await win.fetch('/api/v1/list/menu/main');
    await win.fetch('https://elsewhere.example/api/x', { method: 'POST' });
    expect(send).toHaveBeenCalledTimes(2);
    expect((await win.fetch('/api/v1/play/log', { method: 'POST' })).status).toBe(204);
    const refused = await win.fetch(new Request('https://station.example/api/v1/launch', { method: 'POST' }));
    expect(refused.status).toBe(403);
    expect((await refused.json()).code).toBe('SCREEN_PREVIEW');
    expect(send).toHaveBeenCalledTimes(2);
    expect(onBlocked).toHaveBeenCalledTimes(2);
    undo();
    expect(win.fetch).toBe(send);
  });
});

describe('the frame', () => {
  it('fits the whole design at any window shape', () => {
    expect(previewScale(resolution, { width: 1920, height: 1080 })).toBe(2);
    expect(previewScale(resolution, { width: 1920, height: 934 })).toBeCloseTo(934 / 540);
    expect(previewScale(resolution, { width: 480, height: 900 })).toBe(0.5);
    expect(previewScale(resolution, { width: 0, height: 0 })).toBe(1);
  });
  it('is the design size, centred, and follows the window without reloading', () => {
    window.innerWidth = 1920; window.innerHeight = 934;
    const { container } = render(<ScreenPreviewFrame resolution={resolution} />);
    const frame = container.querySelector('iframe');
    expect(frame.name).toBe(PREVIEW_FRAME_NAME);
    expect(frame.style.width).toBe('960px');
    expect(frame.style.height).toBe('540px');
    expect(parseFloat(frame.style.top)).toBeCloseTo(0);
    expect(parseFloat(frame.style.left)).toBeCloseTo((1920 - 960 * (934 / 540)) / 2);
    act(() => { window.innerWidth = 960; window.innerHeight = 540; window.dispatchEvent(new Event('resize')); });
    expect(container.querySelector('iframe')).toBe(frame);
    expect(frame.style.transform).toBe('scale(1)');
  });
});

describe('lockTouchZoom', () => {
  it('allows scrolling only, and puts the page back', () => {
    const undo = lockTouchZoom(document);
    expect(document.documentElement.style.touchAction).toBe('pan-x pan-y');
    undo();
    expect(document.documentElement.style.touchAction).toBe('');
    expect(typeof lockTouchZoom(null)).toBe('function');
  });
});
