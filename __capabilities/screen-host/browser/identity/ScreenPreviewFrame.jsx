import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PREVIEW_FRAME_NAME, previewScale } from './screenPreview.js';

const windowSize = () => ({ width: window.innerWidth, height: window.innerHeight });

/** This page again, in a frame of the screen's own size, scaled to fill the window. */
export function ScreenPreviewFrame({ resolution, background = '#000', title = 'Screen preview' }) {
  const frame = useRef(null);
  // Read once: the frame keeps its page while the window is resized.
  const [src] = useState(() => window.location.href);
  const [size, setSize] = useState(windowSize);

  const focusFrame = useCallback(() => frame.current?.contentWindow?.focus(), []);
  useEffect(() => {
    const resize = () => setSize(windowSize());
    window.addEventListener('resize', resize);
    // Keys belong to the screen inside, also after switching back to this tab.
    window.addEventListener('focus', focusFrame);
    return () => {
      window.removeEventListener('resize', resize);
      window.removeEventListener('focus', focusFrame);
    };
  }, [focusFrame]);

  const { width, height } = resolution;
  const scale = previewScale(resolution, size);
  return (
    <div className="screen-preview" style={{ position: 'fixed', inset: 0, overflow: 'hidden', backgroundColor: background }}>
      <iframe
        ref={frame}
        name={PREVIEW_FRAME_NAME}
        title={title}
        src={src}
        allow="autoplay; fullscreen; gamepad"
        onLoad={focusFrame}
        style={{
          position: 'absolute',
          left: (size.width - width * scale) / 2,
          top: (size.height - height * scale) / 2,
          width,
          height,
          border: 0,
          transform: `scale(${scale})`,
          transformOrigin: '0 0',
        }}
      />
    </div>
  );
}
