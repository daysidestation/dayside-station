package dev.daysidestation.dayside.cap.audiorecorder;

import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.MediaRecorder;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.ShortBuffer;

/**
 * The device's own microphone, or a USB one when it is plugged in, as mono AAC.
 *
 * The plain MIC source with no call processing: echo, noise and level processing are made for
 * speech and spoil music, and the call source moves to a Bluetooth headset's microphone, which
 * on a tablet that plays to a Bluetooth speaker records nothing.
 */
final class AndroidMicrophone implements Microphone {
    private static final int RATE = 48000;
    private static final int BIT_RATE = 160_000;
    private static final long CODEC_WAIT_US = 10_000;
    private static final long STOP_WAIT_MS = 5_000;

    private final Context context;
    private volatile boolean stopping;
    private AudioRecord record;
    private MediaCodec codec;
    private Thread thread;

    AndroidMicrophone(Context context) { this.context = context; }

    @Override public int sampleRate() { return RATE; }
    @Override public int channels() { return 1; }

    @Override public void start(final Listener listener) throws IOException {
        try {
            int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            // Two seconds of room: a busy tablet must not drop sound.
            record = new AudioRecord(MediaRecorder.AudioSource.MIC, RATE, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT, Math.max(min, RATE * 2 * 2));
            if (record.getState() != AudioRecord.STATE_INITIALIZED) throw new IOException("the microphone did not open");
            AudioDeviceInfo wanted = input();
            if (wanted != null) record.setPreferredDevice(wanted);
            MediaFormat format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, RATE, 1);
            format.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
            format.setInteger(MediaFormat.KEY_BIT_RATE, BIT_RATE);
            format.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384);
            codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC);
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            codec.start();
            record.startRecording();
            if (record.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) throw new IOException("the microphone is in use");
        } catch (IOException | RuntimeException refused) {
            release();
            throw refused instanceof IOException ? (IOException) refused : new IOException(refused.getClass().getSimpleName() + ": " + refused.getMessage());
        }
        thread = new Thread(() -> run(listener), "room-recorder-mic");
        thread.setPriority(Thread.MAX_PRIORITY);
        thread.start();
    }

    @Override public void stop() {
        stopping = true;
        Thread t = thread;
        if (t == null || t == Thread.currentThread()) return;
        try { t.join(STOP_WAIT_MS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
    }

    /** A USB microphone if there is one, else the built-in one. Never Bluetooth. */
    private AudioDeviceInfo input() {
        AudioManager audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        AudioDeviceInfo builtIn = null;
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_INPUTS)) {
            int type = device.getType();
            if (type == AudioDeviceInfo.TYPE_USB_DEVICE || type == AudioDeviceInfo.TYPE_USB_HEADSET) return device;
            if (type == AudioDeviceInfo.TYPE_BUILTIN_MIC && builtIn == null) builtIn = device;
        }
        return builtIn;
    }

    private void run(Listener listener) {
        android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_URGENT_AUDIO);
        String failure = null;
        try {
            ByteBuffer pcm = ByteBuffer.allocateDirect(8192).order(ByteOrder.nativeOrder());
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            long samples = 0;
            while (!stopping) {
                pcm.clear();
                int read = record.read(pcm, pcm.capacity());
                if (read < 0) throw new IOException("the microphone stopped (" + read + ")");
                if (read == 0) continue;
                pcm.limit(read);
                pcm.position(0);
                listener.level(loudness(pcm.asShortBuffer()));
                samples = feed(pcm, samples, listener, info);
                drain(listener, info, false);
            }
            end(samples, listener, info);
        } catch (IOException | RuntimeException broken) {
            failure = broken.getClass().getSimpleName() + ": " + broken.getMessage();
        } finally {
            release();
        }
        // A person's stop is not a failure, even when the encoder's last words were lost.
        if (failure != null && !stopping) listener.failed(failure);
    }

    private long feed(ByteBuffer pcm, long samples, Listener listener, MediaCodec.BufferInfo info) throws IOException {
        while (pcm.hasRemaining()) {
            int at = codec.dequeueInputBuffer(CODEC_WAIT_US);
            // A full encoder is emptied, never skipped: skipping would lose sound.
            if (at < 0) { drain(listener, info, false); continue; }
            ByteBuffer in = codec.getInputBuffer(at);
            in.clear();
            int size = Math.min(in.remaining(), pcm.remaining());
            int limit = pcm.limit();
            pcm.limit(pcm.position() + size);
            in.put(pcm);
            pcm.limit(limit);
            codec.queueInputBuffer(at, 0, size, samples * 1_000_000L / RATE, 0);
            samples += size / 2;
        }
        return samples;
    }

    private void end(long samples, Listener listener, MediaCodec.BufferInfo info) throws IOException {
        for (int tries = 0; tries < 100; tries++) {
            int at = codec.dequeueInputBuffer(CODEC_WAIT_US);
            if (at < 0) { drain(listener, info, false); continue; }
            codec.queueInputBuffer(at, 0, 0, samples * 1_000_000L / RATE, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
            drain(listener, info, true);
            return;
        }
    }

    private void drain(Listener listener, MediaCodec.BufferInfo info, boolean toEnd) throws IOException {
        for (int empty = 0; empty < 100; ) {
            int at = codec.dequeueOutputBuffer(info, toEnd ? CODEC_WAIT_US : 0);
            if (at == MediaCodec.INFO_TRY_AGAIN_LATER) {
                if (!toEnd) return;
                empty++;
                continue;
            }
            if (at < 0) continue;
            boolean config = (info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0;
            if (info.size > 0 && !config) {
                ByteBuffer out = codec.getOutputBuffer(at);
                byte[] frame = new byte[info.size];
                out.position(info.offset);
                out.get(frame);
                listener.frame(frame, frame.length);
            }
            codec.releaseOutputBuffer(at, false);
            if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) return;
        }
    }

    /** 0 to 1 over the 60 dB below full scale, as the page's other level meters read. */
    private static float loudness(ShortBuffer pcm) {
        double sum = 0;
        int n = pcm.remaining();
        for (int i = 0; i < n; i++) { double v = pcm.get(i) / 32768.0; sum += v * v; }
        if (n == 0 || sum == 0) return 0;
        double db = 10 * Math.log10(sum / n);
        return (float) Math.max(0, Math.min(1, (db + 60) / 60));
    }

    private void release() {
        AudioRecord r = record;
        record = null;
        if (r != null) {
            try { r.stop(); } catch (RuntimeException notStarted) { }
            r.release();
        }
        MediaCodec c = codec;
        codec = null;
        if (c != null) {
            try { c.stop(); } catch (RuntimeException notStarted) { }
            c.release();
        }
    }
}
