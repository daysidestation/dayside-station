package dev.daysidestation.dayside.cap.webviewhost;

import android.content.ComponentCallbacks2;
import android.content.res.Configuration;
import java.util.function.IntConsumer;

/** Memory trims that say memory is short, as kiosk.lifecycle lines: a reclaim names itself. */
final class MemoryTrims implements ComponentCallbacks2 {
    private final IntConsumer shortOfMemory;

    MemoryTrims(IntConsumer shortOfMemory) { this.shortOfMemory = shortOfMemory; }

    @Override public void onTrimMemory(int level) { if (KioskLifecycleLog.worthLogging(level)) shortOfMemory.accept(level); }
    @Override public void onConfigurationChanged(Configuration c) { }
    @Override public void onLowMemory() { }
}
