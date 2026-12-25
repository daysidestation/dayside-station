package dev.daysidestation.dayside.cap.audiorecorder;

import java.io.IOException;

/** The microphone and its AAC encoder, as the recorder sees them. */
interface Microphone {
    interface Listener {
        /** One encoded frame, no header. The array is reused after this returns. */
        void frame(byte[] aac, int length) throws IOException;
        /** Loudness of the last moment, 0 to 1 (-60 dB to full scale). */
        void level(float level);
        /** Capture ended by itself. Nothing follows. */
        void failed(String why);
    }

    /** The rate it will record at: known before a recording is made. */
    int sampleRate();
    int channels();
    /** Start capturing on its own thread. Throws when the microphone will not open. */
    void start(Listener listener) throws IOException;
    /** Stop, deliver what the encoder still holds, and return when the last frame is delivered. */
    void stop();
}
