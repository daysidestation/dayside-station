/// Gives the station's sharing page this app's capture in place of a browser's. The page asks for a screen as it
/// would in a browser; the app shows its own picker and hands back pictures, which become the page's video.
enum CapturePage {
    static let handler = "daysideCapture"
    static let script = #"""
    (() => {
      const app = window.webkit?.messageHandlers?.daysideCapture;
      if (!app || !navigator.mediaDevices || window !== window.top) return;
      const bytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
      let live = null;
      const finish = () => {
        const old = live;
        live = null;
        if (!old) return;
        clearInterval(old.again);
        if (old.decoder.state !== 'closed') old.decoder.close();
      };
      const capture = {
        picture(data, key, time, codec) {
          const now = live;
          if (!now || now.decoder.state === 'closed') return;
          if (codec && codec !== now.codec) {
            now.codec = codec;
            now.decoder.configure({ codec, optimizeForLatency: true });
          }
          // Behind: wait for the next whole picture instead of falling further back.
          if (now.decoder.decodeQueueSize > 8) now.skipping = true;
          if (key) now.skipping = false;
          if (now.skipping || now.decoder.state !== 'configured') return;
          now.decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: time, data: bytes(data) }));
        },
        ended() { const track = live?.track; finish(); track?.dispatchEvent(new Event('ended')); },
      };
      Object.defineProperty(window, 'daysideCapture', { value: Object.freeze(capture) });
      navigator.mediaDevices.getDisplayMedia = async () => {
        finish();
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d', { alpha: false });
        let shown, failed;
        const first = new Promise((resolve, reject) => { shown = resolve; failed = reject; });
        const now = live = { skipping: true, codec: null };
        now.decoder = new VideoDecoder({
          output(frame) {
            if (live === now) { now.last?.close(); now.last = frame; context.drawImage(frame, 0, 0, canvas.width, canvas.height); shown(); } else frame.close();
          },
          error(error) { failed(error); if (live === now) capture.ended(); },
        });
        const size = await app.postMessage('start').catch(() => null);
        if (!size) { finish(); throw new DOMException('Nothing was picked', 'NotAllowedError'); }
        canvas.width = size.width; canvas.height = size.height;
        const stream = canvas.captureStream(30);
        const [track] = stream.getVideoTracks();
        now.track = track;
        const stop = track.stop.bind(track);
        track.stop = () => { stop(); if (live === now) finish(); app.postMessage('stop').catch(() => {}); };
        // A still screen sends no pictures, and a screen that joins late needs one.
        now.again = setInterval(() => { if (now.last) context.drawImage(now.last, 0, 0, canvas.width, canvas.height); }, 500);
        await app.postMessage('ready');
        await first;
        return stream;
      };
    })();
    """#
}
