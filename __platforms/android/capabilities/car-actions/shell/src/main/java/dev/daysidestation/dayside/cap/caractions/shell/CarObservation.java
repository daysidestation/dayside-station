package dev.daysidestation.dayside.cap.caractions.shell;

import androidx.annotation.NonNull;
import androidx.lifecycle.DefaultLifecycleObserver;
import androidx.lifecycle.LifecycleOwner;
import dev.daysidestation.dayside.api.PayloadPort;
import java.util.concurrent.Executors;
import java.util.function.BooleanSupplier;
import java.util.function.LongSupplier;

/** Emits only whether the authorized car action list is resumed. */
final class CarObservation implements DefaultLifecycleObserver {
    private final BooleanSupplier servesHost;
    private final LongSupplier clock;

    CarObservation(BooleanSupplier servesHost, LongSupplier clock) {
        this.servesHost = servesHost;
        this.clock = clock;
    }
    private final java.util.concurrent.ScheduledExecutorService observer =
            Executors.newSingleThreadScheduledExecutor();
    private java.util.concurrent.ScheduledFuture<?> heartbeat;
    private void report(boolean visible) {
        try {
            PayloadPort.named("media").call(new org.json.JSONObject().put("op","car-observation")
                    .put("visible",visible).put("sample",clock.getAsLong()).toString(),0);
        } catch (Exception unavailable) { /* no media payload */ }
    }
    @Override public void onResume(@NonNull LifecycleOwner owner) {
        if (servesHost.getAsBoolean()) heartbeat = observer.scheduleWithFixedDelay(
                () -> report(true),0,5,java.util.concurrent.TimeUnit.SECONDS);
    }
    @Override public void onPause(@NonNull LifecycleOwner owner) {
        if (heartbeat != null) {
            heartbeat.cancel(false);
            heartbeat = null;
            observer.execute(() -> report(false));
        }
    }
    @Override public void onDestroy(@NonNull LifecycleOwner owner) { observer.shutdown(); }
}
