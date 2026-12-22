package dev.daysidestation.dayside.shell;

import java.lang.ref.WeakReference;
import java.util.function.Supplier;
import dev.daysidestation.dayside.api.ShellComponents;

/** Survives a payload swap without retaining the Activity or its content. */
final class ResumedWindow implements Supplier<String> {
    private volatile WeakReference<Object> current = new WeakReference<>(null);

    ResumedWindow() { ShellComponents.publish("resumed-window",this); }

    void resume(Object window) { current = new WeakReference<>(window); }
    void pause(Object window) { if (current.get() == window) current.clear(); }

    @Override public String get() {
        Object window = current.get();
        return window == null ? "" : window.getClass().getName();
    }
}
