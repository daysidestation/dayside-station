package dev.daysidestation.dayside.shellkit;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.service.notification.StatusBarNotification;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/**
 * The person's own on/off for each notification category, kept by the app (This device, Notifications).
 * Android lets only the person switch a category in Settings, so the app keeps its own choice and every
 * place that posts asks {@link #allows} first. A category switched off is not posted, and what it already
 * shows is cleared. Android's own switch, where the person used it, still applies on top.
 *
 * <p>Some categories carry a notice Android requires while a service runs (a recording, what is
 * playing, a play starting): the app cannot leave those out, so they have no switch here.
 */
public final class NotificationChoices {
    private NotificationChoices() { }

    private static final String PREFS = "dayside_notification_choices";
    private static final String OFF = "off:";

    /**
     * Categories whose notice a running service must show and has no hidden twin: never switched off
     * by the app. The link home ("Connected to home") is switchable: off, its service leaves the
     * foreground and runs on with no notice (PushLinkService).
     */
    private static final Set<String> SHOWN_WHILE_RUNNING = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "dayside_recording", "default_channel_id", "dayside_play_start", "dayside_service", "dayside_downloads_running")));

    /** Sent to this app's own running services when a choice changes; carries {@link #EXTRA_CHANNEL}. */
    public static final String ACTION_CHANGED = "dev.daysidestation.dayside.NOTIFICATION_CHOICE_CHANGED";
    public static final String EXTRA_CHANNEL = "channel";

    /** Whether the app can switch this category off. */
    public static boolean switchable(String channel) {
        return channel != null && !channel.isEmpty() && !SHOWN_WHILE_RUNNING.contains(channel);
    }

    /** Whether the person lets this category post. True for a category the app cannot switch. */
    public static boolean allows(Context context, String channel) {
        if (context == null || !switchable(channel)) return true;
        return !prefs(context).getBoolean(OFF + channel, false);
    }

    /** Records the person's choice; switching off clears what that category already shows. */
    public static void set(Context context, String channel, boolean on) {
        if (context == null || !switchable(channel)) return;
        prefs(context).edit().putBoolean(OFF + channel, !on).commit();
        if (!on) clearShown(context, channel);
        try {
            context.sendBroadcast(new android.content.Intent(ACTION_CHANGED).setPackage(context.getPackageName()).putExtra(EXTRA_CHANNEL, channel));
        } catch (RuntimeException ignored) { /* nothing listening */ }
    }

    private static void clearShown(Context context, String channel) {
        NotificationManager m = context.getSystemService(NotificationManager.class);
        if (m == null) return;
        try {
            for (StatusBarNotification s : m.getActiveNotifications()) {
                Notification n = s.getNotification();
                if (n == null || !channel.equals(n.getChannelId())) continue;
                if ((n.flags & Notification.FLAG_FOREGROUND_SERVICE) != 0) continue;
                m.cancel(s.getTag(), s.getId());
            }
        } catch (RuntimeException ignored) { /* nothing to clear */ }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext() != null
                ? context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                : context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
