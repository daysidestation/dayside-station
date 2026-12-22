package dev.daysidestation.dayside.cap.pushreceiver;

/**
 * What the platform says this app has used since its battery statistics last reset:
 * Android's SystemHealthManager.takeMyUidSnapshot() on the phone (AndroidUidHealth), a
 * recording in JVM tests. Every figure is cumulative; -1 where the platform will not say.
 */
interface UidHealthSource {
    final class Snapshot {
        /** User plus system CPU time. */
        final long cpuMs;
        /** Partial wake locks held. */
        final long wakeLockMs;
        /** Mobile and Wi-Fi bytes, both ways. */
        final long networkBytes;

        Snapshot(long cpuMs, long wakeLockMs, long networkBytes) {
            this.cpuMs = cpuMs;
            this.wakeLockMs = wakeLockMs;
            this.networkBytes = networkBytes;
        }

        static final Snapshot UNKNOWN = new Snapshot(-1, -1, -1);
    }

    /** Never null: {@link Snapshot#UNKNOWN} when nothing can be read. */
    Snapshot take();
}
