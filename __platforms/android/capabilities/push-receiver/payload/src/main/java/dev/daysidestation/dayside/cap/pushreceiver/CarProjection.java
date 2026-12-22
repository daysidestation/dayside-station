package dev.daysidestation.dayside.cap.pushreceiver;

import android.content.BroadcastReceiver;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;

import java.util.concurrent.Executor;
import java.util.function.Consumer;

/**
 * Whether this phone is projecting to Android Auto, read the way the Car App Library's
 * CarConnection reads it, without the library: Android Auto's provider
 * {@code androidx.car.app.connection} answers a column CarConnectionState (2 is
 * projection), and Android Auto broadcasts CAR_CONNECTION_UPDATED when it changes. The
 * provider is listed in the phone's manifest queries (car-actions). Without Android Auto
 * the query answers nothing and the phone is never projecting.
 */
final class CarProjection {
    static final Uri URI = Uri.parse("content://androidx.car.app.connection");
    static final String COLUMN = "CarConnectionState";
    static final String ACTION = "androidx.car.app.connection.action.CAR_CONNECTION_UPDATED";
    static final int PROJECTION = 2;

    private final Context context;
    private final Executor io;
    private final Consumer<String> log;
    private volatile boolean projecting;
    private BroadcastReceiver receiver;

    CarProjection(Context context, Executor io, Consumer<String> log) {
        this.context = context.getApplicationContext() != null ? context.getApplicationContext() : context;
        this.io = io;
        this.log = log;
    }

    boolean projecting() {
        return projecting;
    }

    /** Reads the state now and on every change; {@code changed} runs on {@code io} after a change. */
    void start(Runnable changed) {
        io.execute(() -> projecting = query() == PROJECTION);
        receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent intent) {
                io.execute(() -> {
                    boolean now = query() == PROJECTION;
                    if (now == projecting) return;
                    projecting = now;
                    log.accept("car: " + (now ? "projecting" : "not projecting"));
                    changed.run();
                });
            }
        };
        IntentFilter filter = new IntentFilter(ACTION);
        // Android Auto, another app, sends it.
        if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED);
        else context.registerReceiver(receiver, filter);
    }

    void stop() {
        BroadcastReceiver r = receiver;
        receiver = null;
        if (r == null) return;
        try { context.unregisterReceiver(r); } catch (IllegalArgumentException notRegistered) { }
    }

    private int query() {
        ContentResolver resolver = context.getContentResolver();
        try (Cursor c = resolver.query(URI, new String[] { COLUMN }, null, null, null)) {
            if (c == null || !c.moveToNext()) return 0;
            int column = c.getColumnIndex(COLUMN);
            return column < 0 ? 0 : c.getInt(column);
        } catch (RuntimeException noAndroidAuto) {
            return 0;
        }
    }
}
