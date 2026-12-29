import { describe, it, expect, vi, afterEach } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { render, fireEvent } from '@testing-library/react';
import fixture from '../../../../../shared/contracts/content-segments/__fixtures__/1995.model.json';
import { SegmentLane } from './SegmentLane.jsx';
import { previewStore } from '../../../../../__app_modules/media/media-library/browser/content-filter/adminWorkspace.mjs';

// The test DOM has no PointerEvent: without one, fireEvent drops clientX (as ReviewTimeline.test.jsx).
if (!window.PointerEvent) window.PointerEvent = class PointerEvent extends MouseEvent { constructor(type, init = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; } };
afterEach(() => { vi.restoreAllMocks(); });

describe('SegmentLane', () => {
  it('draws a band per segment, a bracket per group and a tick per chapter', () => {
    render(<MantineProvider><SegmentLane root={fixture.root} duration={2290} chapters={[{ title: 'a', start: 600, end: 700 }]} selectedId="s1" onSelect={() => {}} /></MantineProvider>);
    expect(document.querySelectorAll('[data-band]')).toHaveLength(11);
    expect(document.querySelectorAll('[data-bracket]')).toHaveLength(5);
    expect(document.querySelectorAll('[data-chapter]')).toHaveLength(1);
    const band = document.querySelector('[data-band="s1"]');
    expect(band.className).toContain('is-selected');
    expect(band.style.left).toBe(`${(168.6 / 2290) * 100}%`);
    expect(document.querySelector('[data-bracket="g0"]').textContent).toBe('Opening');
  });
  it('a band click selects its segment', () => {
    const onSelect = vi.fn();
    render(<MantineProvider><SegmentLane root={fixture.root} duration={2290} chapters={[]} selectedId={null} onSelect={onSelect} /></MantineProvider>);
    fireEvent.click(document.querySelector('[data-band="s3"]'));
    expect(onSelect).toHaveBeenCalledWith('s3', { shift: false });
  });
  it('a click on empty track seeks there', () => {
    const seek = vi.spyOn(previewStore, 'seekTo').mockImplementation(() => {});
    render(<MantineProvider><SegmentLane root={fixture.root} duration={2290} chapters={[]} selectedId={null} onSelect={() => {}} /></MantineProvider>);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 1000, top: 0, height: 30, right: 1000, bottom: 30, x: 0, y: 0 });
    const track = document.querySelector('.cs-lane__track');
    fireEvent.pointerDown(track, { clientX: 500, button: 0 });
    fireEvent.pointerUp(track, { clientX: 500, button: 0 });
    expect(seek).toHaveBeenCalledWith(1145);
  });
});
