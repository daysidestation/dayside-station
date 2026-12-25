package dev.daysidestation.dayside.cap.audiorecorder;

import java.io.IOException;
import java.io.RandomAccessFile;

/**
 * AAC-LC frames with a header on each (ADTS). A file of them has no index to write at the
 * end, so it plays up to wherever it stops, and files put end to end are one stream.
 */
final class Adts {
    static final int HEADER = 7;
    static final int SAMPLES_PER_FRAME = 1024;
    private static final int[] RATES = { 96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000 };

    private Adts() {}

    static byte[] header(int payloadBytes, int sampleRate, int channels) {
        int rate = -1;
        for (int i = 0; i < RATES.length; i++) if (RATES[i] == sampleRate) rate = i;
        if (rate < 0) throw new IllegalArgumentException("no ADTS rate for " + sampleRate);
        int size = payloadBytes + HEADER;
        return new byte[] {
                (byte) 0xFF, (byte) 0xF1,
                (byte) (0x40 | (rate << 2) | (channels >> 2)),
                (byte) (((channels & 3) << 6) | (size >> 11)),
                (byte) (size >> 3),
                (byte) (((size & 7) << 5) | 0x1F),
                (byte) 0xFC };
    }

    /** Whole frames in the file and the byte where the last one ends; a torn tail is not counted. */
    static long[] scan(RandomAccessFile file) throws IOException {
        long at = 0, frames = 0, length = file.length();
        byte[] h = new byte[HEADER];
        while (at + HEADER <= length) {
            file.seek(at);
            file.readFully(h);
            if ((h[0] & 0xFF) != 0xFF || (h[1] & 0xF6) != 0xF0) break;
            int size = ((h[3] & 3) << 11) | ((h[4] & 0xFF) << 3) | ((h[5] & 0xE0) >> 5);
            if (size <= HEADER || at + size > length) break;
            at += size;
            frames++;
        }
        return new long[] { frames, at };
    }
}
