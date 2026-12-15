import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { DismissStackProvider } from '@/lib/ui/dismiss/DismissStackProvider.jsx';

const scanner = vi.hoisted(() => ({ args: null, cameraState: 'live', stop: vi.fn(), lenses: undefined }));
vi.mock("../../../../../frontend/src/lib/camera/useBarcodeScanner.js", () => ({
  useBarcodeScanner: (args) => { scanner.args = args; return { cameraState: scanner.cameraState, stop: scanner.stop, lenses: scanner.lenses, lensIndex: 0, nextLens: () => {} }; },
}));
import { BarcodeCapture } from "./BarcodeCapture.jsx";

const wrap = (ui) => render(<MantineProvider><DismissStackProvider>{ui}</DismissStackProvider></MantineProvider>);

beforeEach(() => { scanner.args = null; scanner.cameraState = 'live'; scanner.lenses = undefined; scanner.stop.mockReset(); });

describe('BarcodeCapture over the shared scanner', () => {
  it('runs the camera only while open', () => {
    wrap(<BarcodeCapture open onClose={vi.fn()} onDecode={vi.fn()} bucket="breakfast" />);
    expect(scanner.args.active).toBe(true);
  });

  it('the in-app scanner is a full-screen stage while scanning and a plain sheet once a code is read', async () => {
    const onDecode = vi.fn(async upc => ({ upc, product: { name: 'Granola', amount: 40, unit: 'g', calories: 170 } }));
    const { container } = wrap(<BarcodeCapture open onClose={vi.fn()} onDecode={onDecode} bucket="breakfast" />);
    const dialog = screen.getByRole('dialog', { name: 'Scan barcode' });
    expect(dialog.classList.contains('ds-sheet--fullscreen')).toBe(true);
    expect(container.ownerDocument.querySelector('.health-barcode .health-barcode__bottom')).toBeTruthy();
    await act(async () => { scanner.args.onDecode('012345678905'); });
    await waitFor(() => expect(screen.getByText('Granola')).toBeTruthy());
    expect(screen.getByRole('dialog', { name: 'Scan barcode' }).classList.contains('ds-sheet--fullscreen')).toBe(false);
  });

  it('quick scan is fullscreen, aspect-preserving, continuous, with no manual entry while the camera works', () => {
    const { container } = wrap(<BarcodeCapture open quickScan onClose={vi.fn()} onDecode={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Scan barcode' }).classList.contains('ds-sheet--fullscreen')).toBe(true);
    expect(container.querySelector('video').style.objectFit).toBe('cover');
    expect(scanner.args.continuous).toBe(true);
    expect(screen.queryByRole('textbox', { name: 'Manual UPC entry' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Enter UPC' })).toBeNull();
  });

  it('hands a camera decode to onDecode with the bucket that opened the sheet', async () => {
    const onDecode = vi.fn(async () => {});
    wrap(<BarcodeCapture open onClose={vi.fn()} onDecode={onDecode} bucket="breakfast" />);
    await act(async () => { scanner.args.onDecode('012345678905'); });
    await waitFor(() => expect(onDecode).toHaveBeenCalledWith('012345678905', 'breakfast', expect.any(AbortSignal)));
    expect(scanner.stop).toHaveBeenCalled();
  });

  it('lateDecodeCannotReplaceReview', async () => {
    const onDecode = vi.fn(async upc => ({ upc, product: { name: 'Granola', amount: 40, unit: 'g', calories: 170 } }));
    const sheet = open => <MantineProvider><DismissStackProvider><BarcodeCapture open={open} onClose={() => {}} onDecode={onDecode} /></DismissStackProvider></MantineProvider>;
    const { rerender } = render(sheet(true));
    const detected = scanner.args.onDecode;
    await act(async () => { detected('012345678905'); detected('042100005264'); });
    expect(onDecode).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toContain('Barcode read');
    expect(screen.getByText('Granola')).toBeTruthy();
    expect(scanner.args.active).toBe(false);
    rerender(sheet(false));
    rerender(sheet(true));
    await act(async () => { detected('042100005264'); });
    expect(onDecode).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Granola')).toBeNull();
  });

  it('releases the camera on freeze and only rearms through Scan another', () => {
    const onDecode = vi.fn();
    wrap(<BarcodeCapture open onClose={() => {}} onDecode={onDecode} />);
    const previousDecode = scanner.args.onDecode;
    fireEvent(document, new Event('freeze'));
    expect(scanner.stop).toHaveBeenCalled();
    expect(scanner.args.active).toBe(false);
    fireEvent(document, new Event('visibilitychange'));
    expect(scanner.args.active).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Scan another' }));
    expect(scanner.args.active).toBe(true);
    previousDecode('012345678905');
    expect(onDecode).not.toHaveBeenCalled();
  });

  it('stops detection when the Android window is hidden', () => {
    wrap(<BarcodeCapture open onClose={() => {}} onDecode={vi.fn()} />);
    fireEvent(window, new Event('dayside:hidden'));
    expect(scanner.stop).toHaveBeenCalled();
    expect(scanner.args.active).toBe(false);
  });

  it('keeps the manual field as the fallback when the camera is denied', async () => {
    scanner.cameraState = 'denied';
    const onDecode = vi.fn(async () => {});
    wrap(<BarcodeCapture open onClose={vi.fn()} onDecode={onDecode} bucket="lunch" />);
    expect(screen.getByText(/Camera unavailable/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Manual UPC entry'), { target: { value: '012345678905' } });
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
    await waitFor(() => expect(onDecode).toHaveBeenCalledWith('012345678905', 'lunch', expect.any(AbortSignal)));
  });

  it('shows a failed lookup and lets the number be tried again', async () => {
    const onDecode = vi.fn(async () => { throw new Error('Lookup failed. Try again.'); });
    wrap(<BarcodeCapture open onClose={vi.fn()} onDecode={onDecode} bucket="lunch" />);
    await act(async () => { scanner.args.onDecode('012345678905'); });
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByLabelText('Manual UPC entry').value).toBe('012345678905');
  });

  describe('quick scan (from the home-screen shortcut)', () => {
    const meals = [{ value: 'breakfast', label: 'Breakfast' }, { value: 'lunch', label: 'Lunch' }];
    const known = async upc => ({ upc, product: { name: 'Granola', amount: 40, unit: 'g', calories: 170 } });

    it('logs each beep at once in a toast, never stops the camera, and keeps Undo in the toast', async () => {
      const onDone = vi.fn();
      const onUndo = vi.fn(async () => true);
      const onConfirm = vi.fn(async () => ({ undoToken: 'u1' }));
      wrap(<BarcodeCapture open quickScan bucket="breakfast" meals={meals} onClose={vi.fn()} onDone={onDone}
        onDecode={known} onConfirm={onConfirm} onUndo={onUndo} />);
      await act(async () => { scanner.args.onDecode('012345678905'); });
      await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
      expect(await screen.findByText('Granola')).toBeTruthy();
      expect(screen.getByText('Today, Breakfast')).toBeTruthy();
      expect(screen.getByRole('status').textContent).toContain('170 kcal · Today, Breakfast');
      expect(scanner.args.active).toBe(true);
      expect(scanner.stop).not.toHaveBeenCalled();
      // No Next, Log item or Scan again: the next code just logs.
      for (const name of ['Log item', 'Scan next', 'Scan again', 'Enter UPC']) expect(screen.queryByRole('button', { name })).toBeNull();
      await act(async () => { scanner.args.onDecode('042100005264'); });
      await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(2));
      expect(onDone).not.toHaveBeenCalled();
      fireEvent.click(screen.getAllByRole('button', { name: 'Undo logged item' })[0]);
      await waitFor(() => expect(onUndo).toHaveBeenCalledWith('u1', expect.any(Function), expect.stringMatching(/^undo-/)));
      expect(await screen.findByText('Removed Granola')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(onDone).toHaveBeenCalledTimes(1);
    });

    it('logs the closest saved food when a misread code is unknown, and says so', async () => {
      const onConfirm = vi.fn(async () => ({ undoToken: 'u2' }));
      const pudding = { upc: '749826002729', product: { name: 'Banana Pudding', amount: 325, unit: 'ml', calories: 140 } };
      wrap(<BarcodeCapture open quickScan bucket="lunch" meals={meals} onClose={vi.fn()} onDone={vi.fn()}
        onDecode={async upc => ({ upc, product: null, suggestions: [pudding] })} onConfirm={onConfirm} onUndo={vi.fn()} />);
      await act(async () => { scanner.args.onDecode('749505002729'); });
      await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ upc: '749826002729', bucket: 'lunch' })));
      expect(await screen.findByText('Banana Pudding (closest match)')).toBeTruthy();
    });

    it('reports an unknown code in a toast and keeps scanning; details are optional', async () => {
      const onUnknown = vi.fn();
      wrap(<BarcodeCapture open quickScan bucket="lunch" meals={meals} onClose={vi.fn()} onDone={vi.fn()}
        onDecode={async upc => ({ upc, product: null })} onUnknown={onUnknown} />);
      await act(async () => { scanner.args.onDecode('0042100005264'); });
      expect(await screen.findByText('Not found: 0042100005264')).toBeTruthy();
      expect(scanner.args.active).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: 'Add details' }));
      expect(onUnknown).toHaveBeenCalledWith('0042100005264', 'lunch');
    });

    it('brings the camera back by itself when the app is visible again', () => {
      wrap(<BarcodeCapture open quickScan bucket="lunch" meals={meals} onClose={vi.fn()} onDecode={vi.fn()} />);
      fireEvent(document, new Event('freeze'));
      expect(scanner.args.active).toBe(false);
      fireEvent(document, new Event('visibilitychange'));
      expect(scanner.args.active).toBe(true);
    });

    it('asks a refused camera again when the app comes back, and offers typing the number meanwhile', () => {
      scanner.cameraState = 'denied';
      wrap(<BarcodeCapture open quickScan bucket="lunch" meals={meals} onClose={vi.fn()} onDecode={vi.fn()} />);
      expect(screen.getByRole('textbox', { name: 'Manual UPC entry' })).toBeTruthy();
      const before = scanner.args.restartKey;
      fireEvent(document, new Event('visibilitychange'));
      expect(scanner.args.restartKey).toBeGreaterThan(before);
    });

    describe('the redesigned screen', () => {
      const today = '2026-11-18';
      afterEach(() => { vi.useRealTimers(); });
      // Decode and log one code with fake timers running, flushing its promises.
      const logOne = async (props = {}) => {
        const onConfirm = vi.fn(async () => ({ undoToken: 'u1' }));
        wrap(<BarcodeCapture open quickScan bucket="lunch" meals={meals} date={today} today={today} onClose={vi.fn()} onDone={vi.fn()}
          onDecode={known} onConfirm={onConfirm} onUndo={vi.fn(async () => true)} {...props} />);
        await act(async () => { scanner.args.onDecode('012345678905'); await vi.advanceTimersByTimeAsync(0); });
        return { onConfirm };
      };

      const openPlace = async () => {
        fireEvent.click(screen.getByRole('button', { name: /Change the day or meal/ }));
        await act(async () => { await vi.advanceTimersByTimeAsync(300); });
      };

      it('names the screen for screen readers only, and opens without focusing Close', async () => {
        vi.useFakeTimers();
        wrap(<BarcodeCapture open quickScan bucket="lunch" meals={meals} onClose={vi.fn()} onDecode={vi.fn()} />);
        await act(async () => { await vi.advanceTimersByTimeAsync(10); });
        const dialog = screen.getByRole('dialog', { name: 'Scan barcode' });
        const heading = dialog.querySelector('.ds-sheet__title');
        expect(heading.classList.contains('ds-sheet__title--hidden')).toBe(true);
        expect(document.activeElement).toBe(heading);
        expect(document.activeElement).not.toBe(screen.getByRole('button', { name: 'Close' }));
        // One top row: the meal on the left; Close sits in the same header.
        const header = dialog.querySelector('.ds-sheet__header');
        expect(header.contains(screen.getByRole('combobox', { name: 'Meal' }))).toBe(true);
        expect(header.contains(screen.getByRole('button', { name: 'Close' }))).toBe(true);
      });

      it('shows one hint line under the box and fades it out after five seconds', async () => {
        vi.useFakeTimers();
        scanner.lenses = [{ deviceId: 'a' }, { deviceId: 'b' }];
        wrap(<BarcodeCapture open quickScan bucket="lunch" meals={meals} onClose={vi.fn()} onDecode={vi.fn()} />);
        const hint = screen.getByText('Tap barcode to focus · swipe for another lens');
        expect(hint.classList.contains('health-quickscan__hint')).toBe(true);
        await act(async () => { await vi.advanceTimersByTimeAsync(4900); });
        expect(hint.hasAttribute('data-fading')).toBe(false);
        await act(async () => { await vi.advanceTimersByTimeAsync(100); });
        expect(hint.hasAttribute('data-fading')).toBe(true);
        await act(async () => { await vi.advanceTimersByTimeAsync(400); });
        expect(screen.queryByText(/Tap barcode to focus/)).toBeNull();
      });

      it('the logged card has the food, its place, and Undo as its only button', async () => {
        vi.useFakeTimers();
        await logOne({ onMove: vi.fn() });
        const card = screen.getByRole('status');
        expect(card.textContent).toContain('Granola');
        expect(card.textContent).toContain('170 kcal · Today, Lunch');
        const buttons = within(card).getAllByRole('button');
        expect(buttons.map(button => button.textContent)).toEqual(['Today, Lunch', 'Undo']);
        expect(within(card).getByRole('button', { name: 'Granola is in Today, Lunch. Change the day or meal' })).toBeTruthy();
        for (const name of [/Dismiss/, /Move to/, /Other day/]) expect(screen.queryByRole('button', { name })).toBeNull();
      });

      it('closes the logged card by itself after six seconds', async () => {
        vi.useFakeTimers();
        await logOne();
        expect(screen.getByText('Granola')).toBeTruthy();
        await act(async () => { await vi.advanceTimersByTimeAsync(5900); });
        expect(screen.getByText('Granola')).toBeTruthy();
        await act(async () => { await vi.advanceTimersByTimeAsync(100); });
        expect(screen.queryByText('Granola')).toBeNull();
      });

      it('tapping the day and meal moves the food to another day through onMove', async () => {
        vi.useFakeTimers();
        const onMove = vi.fn(async () => 'moved');
        const { onConfirm } = await logOne({ onMove });
        const { operationId } = onConfirm.mock.calls[0][0];
        fireEvent.click(screen.getByRole('button', { name: /Change the day or meal/ }));
        // The card waits while its menu is open.
        await act(async () => { await vi.advanceTimersByTimeAsync(7000); });
        fireEvent.click(screen.getByRole('menuitem', { name: 'Yesterday' }));
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        expect(onMove).toHaveBeenCalledWith(operationId, { date: '2026-11-17' });
        // Moved: it says where the food is now, and the log's Undo no longer applies.
        expect(screen.getByRole('status').textContent).toContain('Yesterday, Lunch');
        expect(screen.queryByRole('button', { name: 'Undo logged item' })).toBeNull();
        await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
        expect(screen.queryByText('Granola')).toBeNull();
      });

      it('tapping the day and meal moves the food to another meal', async () => {
        vi.useFakeTimers();
        const onMove = vi.fn(async () => 'moved');
        const { onConfirm } = await logOne({ onMove });
        await openPlace();
        expect(screen.queryByRole('menuitem', { name: 'Lunch' })).toBeNull();
        fireEvent.click(screen.getByRole('menuitem', { name: 'Breakfast' }));
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        expect(onMove).toHaveBeenCalledWith(onConfirm.mock.calls[0][0].operationId, { meal: 'breakfast' });
        expect(screen.getByRole('status').textContent).toContain('Today, Breakfast');
      });

      it('a move that did not happen keeps the card as it was, with its Undo', async () => {
        vi.useFakeTimers();
        await logOne({ onMove: vi.fn(async () => 'not-moved') });
        await openPlace();
        fireEvent.click(screen.getByRole('menuitem', { name: 'Yesterday' }));
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        expect(screen.getByRole('status').textContent).toContain('Today, Lunch');
        expect(screen.getByText('Could not move it.')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Undo logged item' })).toBeTruthy();
      });

      it('Done is a full-width pill; the screen has no other filled button', () => {
        wrap(<BarcodeCapture open quickScan bucket="lunch" meals={meals} onClose={vi.fn()} onDecode={vi.fn()} />);
        const done = screen.getByRole('button', { name: 'Done' });
        expect(done.classList.contains('health-quickscan__done')).toBe(true);
        expect(done.getAttribute('data-block')).toBe('true');
        expect(document.querySelectorAll('.health-quickscan__done')).toHaveLength(1);
      });
    });
  });
});
