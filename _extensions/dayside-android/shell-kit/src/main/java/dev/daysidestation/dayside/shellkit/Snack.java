package dev.daysidestation.dayside.shellkit;

import android.app.Activity;
import android.content.Context;
import android.content.ContextWrapper;
import android.widget.FrameLayout;

/**
 * A line with one action ("Stopped · Undo"): the one Notice (phone 385), shown on the activity that owns
 * {@code host}. The time asked for is capped at the notice's 4 s; it sits above the mini rails, the bottom nav and
 * a screen's own controls wherever {@code host} is.
 */
public final class Snack {
    private Snack() { }

    /** Shows the one Notice on {@code host}'s screen; where it sits is NoticeRules', never the caller's. */
    public static void show(FrameLayout host, DaysideTheme t, String text, String action, Runnable then, long ms) {
        Activity a = activity(host == null ? null : host.getContext());
        if (a != null) Notice.show(a, a.getClass().getSimpleName(), text, action, then);
    }

    private static Activity activity(Context c) {
        while (c instanceof ContextWrapper) {
            if (c instanceof Activity) return (Activity) c;
            c = ((ContextWrapper) c).getBaseContext();
        }
        return null;
    }
}
