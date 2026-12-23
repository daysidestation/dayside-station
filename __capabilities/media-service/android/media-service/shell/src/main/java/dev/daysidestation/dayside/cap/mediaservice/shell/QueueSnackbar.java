package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.app.Activity;

import dev.daysidestation.dayside.shellkit.Notice;

/**
 * The queue verbs' line ("Plays next · Undo", "Queue cleared · Undo"), and Now playing's "Keep 720p" after a quality
 * step: the one Notice (phone 385), a one-line pill above Now playing's controls, the mini rails and the bottom nav,
 * gone after 4 s, on a swipe sideways or down, or on a touch elsewhere.
 */
final class QueueSnackbar {
    private QueueSnackbar() { }

    static void show(Activity activity, String text, Runnable undo) { show(activity, text, "Undo", "queue.undo", undo); }

    /** The same line with another action ({@code label}); {@code tag} names the screen's use in the log. */
    static void show(Activity activity, String text, String label, String tag, Runnable undo) {
        if (activity == null || text == null || text.isEmpty()) return;
        Notice.show(activity, activity.getClass().getSimpleName(), text, undo == null ? null : label, undo);
    }
}
