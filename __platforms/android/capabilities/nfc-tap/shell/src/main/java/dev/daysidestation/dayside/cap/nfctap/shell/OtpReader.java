package dev.daysidestation.dayside.cap.nfctap.shell;

/** Main-thread reader ownership. Workers check live() before requesting or writing a key. */
final class OtpReader {
    private final Runnable enable, disable;
    private boolean enabled;
    private volatile boolean live = true;

    OtpReader(Runnable enable, Runnable disable) {
        this.enable = enable;
        this.disable = disable;
    }

    boolean live() { return live; }

    void resume() {
        if (!live || enabled) return;
        enable.run();
        enabled = true;
    }

    void pause() {
        if (!enabled) return;
        enabled = false;
        disable.run();
    }

    void end() {
        live = false;
        pause();
    }
}
