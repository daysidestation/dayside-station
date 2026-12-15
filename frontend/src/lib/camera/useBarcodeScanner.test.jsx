import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { useBarcodeScanner, RETAIL_BARCODE_FORMATS, backLenses, chooseLens } from './useBarcodeScanner.js';

const zxing = vi.hoisted(() => ({ decodeFromVideoElement: vi.fn(), stop: vi.fn(), formats: null }));
vi.mock('@zxing/browser', () => ({
  BarcodeFormat: { UPC_A: 14, UPC_E: 15, EAN_13: 7, EAN_8: 6, QR_CODE: 11, CODE_128: 4, CODE_39: 2, DATA_MATRIX: 5 },
  BrowserMultiFormatReader: class {
    set possibleFormats(value) { zxing.formats = value; }
    decodeFromVideoElement(video, callback) { return zxing.decodeFromVideoElement(video, callback); }
  },
}));

function Probe({ active = true, onDecode, restartKey = 0, continuous = false, formats = undefined }) {
  const videoRef = useRef(null);
  const { cameraState } = useBarcodeScanner({ active, videoRef, onDecode, restartKey, continuous, ...(formats ? { formats } : {}) });
  return <><video ref={videoRef} /><output data-testid="state">{cameraState}</output></>;
}

let tracks;
const setCamera = (value) => Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value });

beforeEach(() => {
  tracks = [{ stop: vi.fn() }];
  setCamera({ getUserMedia: vi.fn(async () => ({ getTracks: () => tracks })) });
  window.HTMLMediaElement.prototype.play = vi.fn(async () => {});
  // happy-dom's setter only takes its own MediaStream; the fake stream is a plain object.
  Object.defineProperty(window.HTMLMediaElement.prototype, 'srcObject', {
    configurable: true,
    get() { return this.__stream ?? null; },
    set(value) { this.__stream = value; },
  });
  delete window.BarcodeDetector;
  zxing.decodeFromVideoElement.mockReset();
  zxing.stop.mockReset();
  zxing.formats = null;
});
afterEach(() => { cleanup(); delete window.BarcodeDetector; });

describe('useBarcodeScanner', () => {
  it('reads with the native BarcodeDetector, reports one decode, and releases the camera', async () => {
    const detect = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([{ rawValue: '9780000000002' }]);
    const made = vi.fn();
    window.BarcodeDetector = class { constructor(options) { made(options); } detect(video) { return detect(video); } };
    const onDecode = vi.fn();
    render(<Probe onDecode={onDecode} />);
    await waitFor(() => expect(onDecode).toHaveBeenCalledWith('9780000000002'));
    expect(onDecode).toHaveBeenCalledTimes(1);
    expect(made).toHaveBeenCalledWith({ formats: [...RETAIL_BARCODE_FORMATS] });
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
    expect(tracks[0].stop).toHaveBeenCalled();
    expect(zxing.decodeFromVideoElement).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('done'));
    expect(document.querySelector('video').srcObject).toBeNull();
  });

  it('falls back to the lazily loaded zxing reader where there is no native detector', async () => {
    zxing.decodeFromVideoElement.mockImplementation(async (_video, callback) => {
      // zxing calls back on every frame it reads; two agreeing reads make one decode.
      setTimeout(() => { callback({ getText: () => '9780000000002' }); callback({ getText: () => '9780000000002' }); }, 0);
      return { stop: zxing.stop };
    });
    const onDecode = vi.fn();
    render(<Probe onDecode={onDecode} />);
    await waitFor(() => expect(onDecode).toHaveBeenCalledWith('9780000000002'));
    expect(zxing.stop).toHaveBeenCalled();
    expect(tracks[0].stop).toHaveBeenCalled();
    // Only the retail formats, so a QR code or a shelf label is not read as a number.
    expect(zxing.formats).toEqual([14, 15, 7, 6]);
  });

  it('maps the non-retail formats the phone scanner asks for onto zxing formats', async () => {
    zxing.decodeFromVideoElement.mockImplementation(async (_video, callback) => {
      setTimeout(() => { callback({ getText: () => 'go:office:plex:1' }); callback({ getText: () => 'go:office:plex:1' }); }, 0);
      return { stop: zxing.stop };
    });
    const onDecode = vi.fn();
    render(<Probe onDecode={onDecode} formats={['qr_code', 'code_128', 'code_39', 'data_matrix', 'ean_13']} />);
    await waitFor(() => expect(onDecode).toHaveBeenCalledWith('go:office:plex:1'));
    expect(zxing.formats).toEqual([11, 4, 2, 5, 7]);
  });

  it('ignores a single misread frame and waits for two reads that agree', async () => {
    const detect = vi.fn()
      .mockResolvedValueOnce([{ rawValue: '749505002729' }])
      .mockResolvedValueOnce([])
      .mockResolvedValue([{ rawValue: '749826002729' }]);
    window.BarcodeDetector = class { detect(video) { return detect(video); } };
    const onDecode = vi.fn();
    render(<Probe onDecode={onDecode} />);
    await waitFor(() => expect(onDecode).toHaveBeenCalledTimes(1));
    expect(onDecode).toHaveBeenCalledWith('749826002729');
    expect(onDecode).not.toHaveBeenCalledWith('749505002729');
  });

  it('continuous mode keeps reading: one report per code in view, then the next code', async () => {
    const frames = ['111', '111', '111', '111', '222', '222', '222'];
    const detect = vi.fn(async () => { const next = frames.shift(); return next ? [{ rawValue: next }] : []; });
    window.BarcodeDetector = class { detect(video) { return detect(video); } };
    const onDecode = vi.fn();
    render(<Probe onDecode={onDecode} continuous />);
    await waitFor(() => expect(onDecode).toHaveBeenCalledTimes(2));
    expect(onDecode.mock.calls.map(call => call[0])).toEqual(['111', '222']);
    expect(tracks[0].stop).not.toHaveBeenCalled();
    expect(screen.getByTestId('state').textContent).toBe('live');
  });

  it('reports denied when the camera is refused', async () => {
    navigator.mediaDevices.getUserMedia.mockRejectedValue(new Error('NotAllowedError'));
    render(<Probe onDecode={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('denied'));
  });

  it('reports denied where the browser has no camera API at all', async () => {
    setCamera(undefined);
    render(<Probe onDecode={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('denied'));
  });

  it('opens nothing while inactive, and releases the camera when it goes inactive', async () => {
    const { rerender } = render(<Probe active={false} onDecode={vi.fn()} />);
    expect(screen.getByTestId('state').textContent).toBe('idle');
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
    window.BarcodeDetector = class { detect() { return Promise.resolve([]); } };
    rerender(<Probe active onDecode={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('live'));
    rerender(<Probe active={false} onDecode={vi.fn()} />);
    expect(tracks[0].stop).toHaveBeenCalled();
    expect(screen.getByTestId('state').textContent).toBe('idle');
  });

  it('scans again when the restart key changes', async () => {
    window.BarcodeDetector = class { detect() { return Promise.resolve([{ rawValue: '012345678905' }]); } };
    const onDecode = vi.fn();
    const { rerender } = render(<Probe onDecode={onDecode} restartKey={0} />);
    await waitFor(() => expect(onDecode).toHaveBeenCalledTimes(1));
    rerender(<Probe onDecode={onDecode} restartKey={1} />);
    await waitFor(() => expect(onDecode).toHaveBeenCalledTimes(2));
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(2);
  });
});

describe('choosing the lens', () => {
  const devices = [
    { kind: 'audioinput', deviceId: 'mic', label: 'mic' },
    { kind: 'videoinput', deviceId: 'tele', label: 'camera2 2, facing back' },
    { kind: 'videoinput', deviceId: 'selfie', label: 'camera2 1, facing front' },
    { kind: 'videoinput', deviceId: 'main', label: 'camera2 0, facing back' },
    { kind: 'videoinput', deviceId: 'wide', label: 'camera2 3, facing back' },
  ];

  it('lists the back lenses, main lens first', () => {
    expect(backLenses(devices).map((l) => l.deviceId)).toEqual(['main', 'tele', 'wide']);
    expect(backLenses(undefined)).toEqual([]);
  });

  it('opens the picked lens, else the one that last read a code, else the main lens', () => {
    const lenses = backLenses(devices);
    expect(chooseLens(lenses)).toBe('main');
    expect(chooseLens(lenses, { remembered: 'wide' })).toBe('wide');
    expect(chooseLens(lenses, { picked: 'tele', remembered: 'wide' })).toBe('tele');
    expect(chooseLens(lenses, { remembered: 'gone' })).toBe('main');
    expect(chooseLens([], {})).toBeNull();
  });

  it('reopens on the main lens when the browser opened the telephoto', async () => {
    window.localStorage?.removeItem?.('dayside.barcode.lens');
    const stops = [];
    const streamFor = (deviceId) => {
      const track = { stop: vi.fn(), label: deviceId, getSettings: () => ({ deviceId }), getCapabilities: () => ({}) };
      stops.push(track.stop);
      return { getTracks: () => [track], getVideoTracks: () => [track] };
    };
    const getUserMedia = vi.fn(async ({ video }) => streamFor(video.deviceId?.exact || 'tele'));
    setCamera({ getUserMedia, enumerateDevices: vi.fn(async () => devices) });
    window.BarcodeDetector = class { detect() { return Promise.resolve([]); } };
    render(<Probe onDecode={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('live'));
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia.mock.calls[1][0].video.deviceId).toEqual({ exact: 'main' });
    expect(stops[0]).toHaveBeenCalled();
  });
});
