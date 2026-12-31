import { useEffect, useMemo, useRef, useState } from 'react';
import getLogger from '../../../frontend/src/lib/logging/Logger.js';
import { useAudioProbe } from '../../../frontend/src/modules/Input/hooks/useAudioProbe.js';
import { useMediaDevices } from '../../../frontend/src/modules/Input/hooks/useMediaDevices.js';
import { useNativeAudioBridge } from '../../../frontend/src/modules/Input/hooks/useNativeAudioBridge.js';
import { useWebcamStream } from '../../../frontend/src/modules/Input/hooks/useWebcamStream.js';

/** After this the people in the call are told that there is no picture. One that comes later is still used. */
export const CAMERA_LATE_MS = 12_000;

/** One microphone, open while `ready`. */
function useMicrophone(deviceId, ready) {
  const [stream, setStream] = useState(null);
  useEffect(() => {
    if (!ready || !deviceId) return undefined;
    let gone = false, opened = null;
    const stop = () => opened?.getTracks().forEach(track => track.stop());
    navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: deviceId } }, video: false }).then(found => {
      opened = found;
      if (gone) stop(); else setStream(found);
    }).catch(error => getLogger().child({ component: 'useScreenMedia' }).warn('microphone.failed', { error: error.name || error.message }));
    return () => { gone = true; stop(); setStream(null); };
  }, [deviceId, ready]);
  return stream;
}

/**
 * A household screen's own camera and microphone, from the device's `input` settings. `inputConfig` is undefined until
 * they are known, and null for a device without any. A screen with an audio bridge takes its microphone from there.
 */
export function useScreenMedia(inputConfig) {
  const configLoaded = inputConfig !== undefined;
  const audioBridgeConfig = inputConfig?.audio_bridge || null;

  const {
    audioDevices,
    selectedVideoDevice,
    selectedAudioDevice,
    ready: devicesReady,
  } = useMediaDevices({
    enabled: configLoaded,
    preferredCameraPattern: inputConfig?.preferred_camera,
    preferredMicPattern: inputConfig?.preferred_mic,
  });

  // ── Audio source strategy: bridge-first when configured ──
  const hasBridge = !!audioBridgeConfig;

  // Enable bridge immediately when configured (don't wait for probe)
  const bridge = useNativeAudioBridge({
    enabled: configLoaded && hasBridge,
    url: audioBridgeConfig?.url,
    gain: audioBridgeConfig?.gain,
    aec: audioBridgeConfig?.aec,
    target_buffer_ms: audioBridgeConfig?.target_buffer_ms,
    max_buffer_ms: audioBridgeConfig?.max_buffer_ms,
  });

  // Suppress probe while bridge is being attempted:
  //   - Config not loaded → suppress (don't probe before we know if bridge exists)
  //   - Bridge configured and not terminal → suppress (avoid getUserMedia locking MIC)
  //   - Bridge 'unavailable' (code 1011) → unsuppress (fallback to probe)
  //   - No bridge configured → unsuppress (probe as normal)
  const bridgeTerminal = bridge.status === 'unavailable';
  const suppressProbe = !configLoaded || (hasBridge && !bridgeTerminal);

  const probe = useAudioProbe(suppressProbe ? [] : audioDevices, {
    preferredDeviceId: selectedAudioDevice,
  });

  // When probe finds a working device, use it. When the bridge is active, its
  // sound is used and the browser's microphone stays closed.
  const bridgeActive = bridge.status === 'connected';
  const effectiveAudioDevice = bridgeActive ? null : (probe.workingDeviceId || selectedAudioDevice);

  // Beside a bridge the browser's microphone is only a way out, so it waits until the devices are known.
  const microphone = useMicrophone(effectiveAudioDevice, configLoaded && (!hasBridge || devicesReady));

  const { videoRef, stream, error } = useWebcamStream(selectedVideoDevice, {
    videoResolution: inputConfig?.video_resolution,
    ready: configLoaded && devicesReady,
  });
  // A camera whose own service is down neither opens nor fails.
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    if (stream || !configLoaded) return undefined;
    const timer = setTimeout(() => setLate(true), CAMERA_LATE_MS);
    return () => clearTimeout(timer);
  }, [configLoaded, stream]);
  const cameraError = useMemo(() => error ?? (late ? new Error('The camera has not answered') : null), [error, late]);

  // Voice and pictures come from two places and join the call as each arrives.
  const voice = bridgeActive ? bridge.stream : microphone;
  const mergedStream = useMemo(() => {
    const tracks = [...voice?.getAudioTracks() ?? [], ...stream?.getVideoTracks() ?? []];
    return tracks.length ? new MediaStream(tracks) : null;
  }, [stream, voice]);
  // Chrome's WebRTC encoder may honor these even for a track that is not from getUserMedia, using the speaker output
  // as the echo reference.
  useEffect(() => {
    if (!bridgeActive) return;
    bridge.stream?.getAudioTracks().forEach(track => {
      track.applyConstraints({ echoCancellation: true, noiseSuppression: true, autoGainControl: true }).catch(() => {});
    });
  }, [bridgeActive, bridge.stream]);

  return { videoRef, stream, mergedStream, bridge, bridgeActive, cameraError };
}

/** Gives the audio bridge what the speaker plays, so that it can take the other end's voice out of the microphone. */
export function useEchoReference({ remoteStream, bridge, active, logger }) {
  // AEC reference signal — tap remote audio and feed to main-thread AEC.
  //
  // The tap runs in an AudioWorklet, not a ScriptProcessorNode. The mic and
  // reference rings are paired by sample COUNT, so every reference sample the
  // tap fails to deliver shifts the two streams by that much for the rest of
  // the call. A ScriptProcessor's callback runs on the main thread and Chrome
  // drops it whenever that thread is busy (React render, video decode), 512
  // samples at a time; a few dozen drops push the reference behind the echo
  // it is meant to predict and Speex has nothing it can subtract. A worklet
  // process() runs on the audio thread and never skips; its port messages
  // queue rather than drop. The worklet also watches currentFrame so an
  // audio-thread underrun is zero-filled instead of silently lost.
  const refTapRef = useRef(null);

  useEffect(() => {
    if (!remoteStream || !active) return;

    const audioTracks = remoteStream.getAudioTracks();
    if (audioTracks.length === 0) return;

    let cancelled = false;
    const ctx = new AudioContext({ sampleRate: 48000 });
    // Android WebView starts AudioContext suspended — resume or the graph
    // never runs and AEC never gets reference data.
    ctx.resume().catch(() => {});
    const source = ctx.createMediaStreamSource(new MediaStream(audioTracks));
    const tapSource = `
class RefTapProcessor extends AudioWorkletProcessor {
  constructor() { super(); this.expected = null; this.gaps = 0; this.gapSamples = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    if (this.expected !== null && currentFrame > this.expected) {
      const missing = currentFrame - this.expected;
      this.gaps += 1; this.gapSamples += missing;
      this.port.postMessage({ gap: missing, gaps: this.gaps, gapSamples: this.gapSamples });
      this.port.postMessage({ ref: new Float32Array(missing) });
    }
    this.expected = currentFrame + ch.length;
    const copy = new Float32Array(ch.length); copy.set(ch);
    this.port.postMessage({ ref: copy }, [copy.buffer]);
    return true;
  }
}
registerProcessor('ref-tap', RefTapProcessor);`;
    const blobUrl = URL.createObjectURL(new Blob([tapSource], { type: 'application/javascript' }));
    let node = null;
    let gapsReported = 0;
    (async () => {
      try {
        await ctx.audioWorklet.addModule(blobUrl);
        if (cancelled) return;
        node = new AudioWorkletNode(ctx, 'ref-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
        node.port.onmessage = event => {
          const msg = event.data;
          if (msg.ref) bridge.feedReference(msg.ref);
          else if (msg.gap && msg.gaps >= gapsReported + 10) {
            gapsReported = msg.gaps;
            logger.warn('aec-ref-gap', { gaps: msg.gaps, gapMs: Math.round(msg.gapSamples / 48) });
          }
        };
        // The worklet must be connected to the destination to be pulled;
        // its output is silenced so the tap is never audible.
        const muteGain = ctx.createGain();
        muteGain.gain.value = 0;
        source.connect(node);
        node.connect(muteGain);
        muteGain.connect(ctx.destination);
        refTapRef.current = { ctx, source, node, muteGain };
        logger.info('aec-ref-tap-started', { audioTracks: audioTracks.length, tap: 'worklet' });
      } catch (error) {
        logger.error('aec-ref-tap-failed', { error: error.message });
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
    })();

    return () => {
      cancelled = true;
      const tap = refTapRef.current;
      if (tap) { tap.node.port.onmessage = null; tap.source.disconnect(); tap.node.disconnect(); tap.muteGain.disconnect(); }
      else source.disconnect();
      ctx.close().catch(() => {});
      refTapRef.current = null;
      logger.info('aec-ref-tap-stopped');
    };
    // narrowed to bridge.feedReference (the stable method), not the bridge object — this is a
    // live WebRTC echo-cancellation audio tap; real-time audio/hardware capture code.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remoteStream, active, bridge.feedReference, logger]);
}
