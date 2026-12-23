package dev.daysidestation.dayside.cap.pushreceiver;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationChannelGroup;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.service.notification.StatusBarNotification;

import dev.daysidestation.dayside.cap.pushreceiver.shell.ApprovalActivity;
import dev.daysidestation.dayside.cap.pushreceiver.shell.AttentionActivity;
import dev.daysidestation.dayside.shellkit.SpecialPermissionChecks;

import android.app.RemoteInput;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.net.URLEncoder;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;

/**
 * Shows a household push as an Android notification at the level AttentionRenderer
 * decides: passive on the family's low channel, heads-up on one of its alert channels,
 * wake as heads-up that also turns the screen on for 10 s, full-screen as a full-screen
 * intent to the shell's AttentionActivity. The catalog vibration is played here, not by the
 * channel. A tag replaces the card shown under it. A tap opens the push's page through this
 * app's link activity, where the link is checked like any other; with no page it opens the
 * app. A full-screen push's tap opens its view again.
 *
 * An approval push (ApprovalPrompt) gets its answers on the card: Approve, Options (the
 * terms sheet with the presets and the custom terms) and Deny (an inline reply, or a plain
 * button when the request takes no message). Each opens the shell's ApprovalActivity, which
 * hands the press to the payload's ApprovalPort to be signed and sent.
 */
final class AndroidPushRenderer implements PushRenderer {
    /** The two channels before attention levels; removed so Settings lists only the families. */
    static final String[] OLD_CHANNELS = { "dayside_push_alerts", "dayside_push" };
    static final long WAKE_MS = 10_000L;
    private static final String ICON = "ic_dayside_small";
    private static final String EXTRA_ID = "dev.daysidestation.dayside.push.id";
    /** Every card of this renderer has Android id 1; the tag tells them apart. */
    private static final int ANDROID_ID = 1;

    private final Context context;
    private final Supplier<String> installKey;
    private final Supplier<String> attentionMax;
    private final Supplier<String> baseUrl;
    /** Saving battery: AttentionRenderer lowers wake and full-screen (BatteryWatch). */
    private final BooleanSupplier economy;
    private final boolean viewInstalled;
    private final boolean approvalsInstalled;
    private final Set<String> made = Collections.synchronizedSet(new HashSet<>());
    /** The last push posted under each card key, to post again after an inline reply that was not sent. */
    private final Map<String, JSONObject> lastPosted = Collections.synchronizedMap(new LinkedHashMap<String, JSONObject>(16, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, JSONObject> eldest) { return size() > 32; }
    });

    AndroidPushRenderer(Context context, Supplier<String> installKey, Supplier<String> attentionMax, Supplier<String> baseUrl,
                        BooleanSupplier economy) {
        this.context = context;
        this.installKey = installKey;
        this.attentionMax = attentionMax;
        this.baseUrl = baseUrl;
        this.economy = economy;
        this.viewInstalled = viewInstalled();
        this.approvalsInstalled = approvalsInstalled();
    }

    /** An installed shell from before approvals lacks their activities: an approval push then shows without answers. */
    private static boolean approvalsInstalled() {
        try {
            ApprovalActivity.class.getName();
            return true;
        } catch (LinkageError olderShell) {
            return false;
        }
    }

    /** An installed shell from before the full-screen view lacks the activity: full-screen then shows heads-up. */
    private static boolean viewInstalled() {
        try {
            AttentionActivity.class.getName();
            return true;
        } catch (LinkageError olderShell) {
            return false;
        }
    }

    private NotificationManager manager() {
        Object m = context.getSystemService(Context.NOTIFICATION_SERVICE);
        return m instanceof NotificationManager ? (NotificationManager) m : null;
    }

    /** Removes the channels from before attention levels. Safe on every start. */
    void ensureChannels() {
        NotificationManager m = manager();
        if (m == null) return;
        for (String old : OLD_CHANNELS) {
            if (m.getNotificationChannel(old) != null) m.deleteNotificationChannel(old);
        }
        // Families named before sentence case ("approvals"): the same id again renames the group.
        try {
            for (NotificationChannelGroup g : m.getNotificationChannelGroups()) {
                String name = g.getName() == null ? null : g.getName().toString();
                String want = ChannelPlan.renamed(g.getId(), name);
                if (want != null) m.createNotificationChannelGroup(new NotificationChannelGroup(g.getId(), want));
            }
        } catch (RuntimeException unreadable) {
            // The next push names its own group again.
        }
    }

    /** The family's group and the tier's channel, made the first time a push needs them. */
    private String channel(NotificationManager m, String producerChannel, ChannelPlan.Tier tier) {
        String family = ChannelPlan.family(producerChannel);
        String id = ChannelPlan.channelId(family, tier);
        if (made.contains(id)) return id;
        String group = ChannelPlan.groupId(family);
        m.createNotificationChannelGroup(new NotificationChannelGroup(group, ChannelPlan.familyLabel(producerChannel)));
        NotificationChannel ch = new NotificationChannel(id, tier.label,
                tier.high() ? NotificationManager.IMPORTANCE_HIGH : NotificationManager.IMPORTANCE_LOW);
        ch.setGroup(group);
        ch.enableVibration(false);
        if (tier == ChannelPlan.Tier.ALERT_MUTE) {
            ch.setSound(null, null);
        } else if (tier == ChannelPlan.Tier.ALARM) {
            ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM), new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        }
        if (tier.high()) ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        m.createNotificationChannel(ch);
        made.add(id);
        return id;
    }

    private AttentionRenderer.DeviceState state(NotificationManager m) {
        boolean fsi;
        try {
            fsi = SpecialPermissionChecks.granted(context, "fullScreenIntent");
        } catch (LinkageError olderShell) {
            fsi = false;
        }
        int filter = m.getCurrentInterruptionFilter();
        boolean dnd = filter != NotificationManager.INTERRUPTION_FILTER_ALL && filter != NotificationManager.INTERRUPTION_FILTER_UNKNOWN;
        Object audio = context.getSystemService(Context.AUDIO_SERVICE);
        boolean ringerOff = audio instanceof AudioManager && ((AudioManager) audio).getRingerMode() == AudioManager.RINGER_MODE_SILENT;
        return new AttentionRenderer.DeviceState(attentionMax.get(), fsi, viewInstalled, dnd, ringerOff, economy.getAsBoolean());
    }

    @Override public Result post(JSONObject n) {
        return post(n, false);
    }

    private Result post(JSONObject n, boolean again) {
        Attention asked = Attention.of(n);
        NotificationManager m = manager();
        if (m == null || !m.areNotificationsEnabled()) return Result.notShown(asked.level, "notifications_off");
        AttentionRenderer.Plan plan = AttentionRenderer.plan(asked, state(m));
        JSONObject p = n.optJSONObject("presentation");
        if (p == null) p = new JSONObject();
        String producerChannel = p.isNull("channel") ? null : p.optString("channel", null);
        String channel = channel(m, producerChannel, plan.tier);
        if (blocked(m, channel, ChannelPlan.groupId(ChannelPlan.family(producerChannel)))) {
            return Result.notShown(plan.requested, "notifications_off");
        }
        if (!personAllows(channel)) return Result.notShown(plan.requested, "category_off");
        String id = n.optString("id");
        String key = androidTag(id, p.optString("tag", ""));
        String title = clip(n.optString("title", ""), 120);
        String body = clip(n.optString("body", ""), 1000);
        int icon = context.getResources().getIdentifier(ICON, "drawable", context.getPackageName());
        Bundle extras = new Bundle();
        extras.putString(EXTRA_ID, id);
        Notification.Builder b = new Notification.Builder(context, channel)
                .setSmallIcon(icon != 0 ? icon : android.R.drawable.ic_dialog_info)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setOnlyAlertOnce(again || p.optBoolean("alertOnce", false))
                .addExtras(extras);
        ApprovalPrompt approval = approvalsInstalled ? ApprovalPrompt.of(n) : null;
        if (approval != null) {
            // Answered from the card, not by a tap on it.
            b.setAutoCancel(false);
            addApprovalActions(b, n, approval);
        }
        long ttl = p.optLong("ttlSeconds", 0);
        if (ttl > 0) b.setTimeoutAfter(ttl * 1000L);
        String group = p.optString("group", "");
        if (!group.isEmpty() && !"null".equals(group)) b.setGroup(group);
        if (Attention.rank(plan.rendered) >= Attention.rank(Attention.WAKE)) b.setVisibility(Notification.VISIBILITY_PUBLIC);

        PendingIntent tap = null;
        if (plan.fullScreen() && !again) {
            String view = AttentionView.build(n, key, asked.timeoutSec, this::linkTo, this::absolute).toString();
            PendingIntent full = PendingIntent.getActivity(context, ("full:" + id).hashCode(),
                    AttentionActivity.intent(context, view), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            b.setFullScreenIntent(full, true)
                    .setCategory(Notification.CATEGORY_ALARM); // alarms pass Do Not Disturb by default; calls depend on "calls from"
            tap = full;
        } else if (plan.wakesScreen()) {
            b.setCategory(Notification.CATEGORY_REMINDER);
        }
        if (tap == null) {
            Intent open = tapIntent(p.optString("deepLink", ""));
            if (open != null) {
                tap = PendingIntent.getActivity(context, id.hashCode(), open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            }
        }
        if (tap != null) b.setContentIntent(tap);
        m.notify(key, ANDROID_ID, b.build());
        lastPosted.put(key, n);
        if (again) return new Result(true, plan.rendered, plan.requested, plan.reason);
        if (plan.wakesScreen()) wake();
        if (plan.vibration != null) vibrate(plan.vibration, plan.critical);
        return new Result(true, plan.rendered, plan.requested, plan.reason);
    }

    /** Approve, Options and Deny on the card (Android shows three). Labels from the push's actions. */
    private void addApprovalActions(Notification.Builder b, JSONObject n, ApprovalPrompt a) {
        String prefix = a.actionPrefix();
        String sheet = a.sheet().toString();
        b.addAction(new Notification.Action.Builder(null, actionLabel(n, prefix + "APPROVE", "Approve"),
                approvalIntent(n, a, prefix + "APPROVE", sheet, false)).build());
        if (!a.presets.isEmpty() || !a.custom.isEmpty()) {
            b.addAction(new Notification.Action.Builder(null, "Options",
                    approvalIntent(n, a, prefix + "TERMS", sheet, false)).build());
        }
        boolean takesMessage = !ApprovalPrompt.DENY_OFF.equals(a.denyMessage);
        Notification.Action.Builder deny = new Notification.Action.Builder(null, actionLabel(n, prefix + "DENY", "Deny"),
                approvalIntent(n, a, prefix + "DENY", sheet, takesMessage));
        if (takesMessage) {
            deny.addRemoteInput(new RemoteInput.Builder(ApprovalActivity.REPLY_KEY)
                    .setLabel(ApprovalPrompt.DENY_REQUIRED.equals(a.denyMessage) ? "Why not (needed)" : "Message (optional)")
                    .build());
        }
        b.addAction(deny.build());
    }

    /** Opens ApprovalActivity with the press. A reply's intent is mutable: Android adds the typed text to it. */
    private PendingIntent approvalIntent(JSONObject n, ApprovalPrompt a, String actionId, String sheet, boolean reply) {
        String press = a.press(n, actionId).toString();
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (reply ? PendingIntent.FLAG_MUTABLE : PendingIntent.FLAG_IMMUTABLE);
        return PendingIntent.getActivity(context, actionId.hashCode(), ApprovalActivity.intent(context, press, sheet), flags);
    }

    private static String actionLabel(JSONObject n, String actionId, String fallback) {
        JSONArray actions = n.optJSONArray("actions");
        for (int i = 0; actions != null && i < actions.length(); i++) {
            JSONObject a = actions.optJSONObject(i);
            if (a != null && actionId.equals(a.optString("id"))) {
                String label = a.optString("label", "").trim();
                if (!label.isEmpty()) return clip(label, 40);
            }
        }
        return fallback;
    }

    @Override public void outcome(String tag, String notificationId, String text) {
        String key = androidTag(notificationId, tag);
        closeView(key);
        NotificationManager m = manager();
        if (m == null) return;
        JSONObject last = lastPosted.remove(key);
        String producerChannel = null;
        String title = "Approval";
        if (last != null) {
            JSONObject p = last.optJSONObject("presentation");
            if (p != null && !p.isNull("channel")) producerChannel = p.optString("channel", null);
            title = clip(last.optString("title", title), 120);
        }
        String channel = channel(m, producerChannel, ChannelPlan.Tier.LOW);
        // The person switched this category off on This device: no outcome card either.
        if (!personAllows(channel)) return;
        int icon = context.getResources().getIdentifier(ICON, "drawable", context.getPackageName());
        Bundle extras = new Bundle();
        extras.putString(EXTRA_ID, notificationId);
        m.notify(key, ANDROID_ID, new Notification.Builder(context, channel)
                .setSmallIcon(icon != 0 ? icon : android.R.drawable.ic_dialog_info)
                .setContentTitle(title)
                .setContentText(clip(text, 200))
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .addExtras(extras)
                .build());
    }

    @Override public void restore(String tag) {
        JSONObject last = lastPosted.get(androidTag("", tag));
        if (last != null) post(last, true);
    }

    /** The person's own switch for the category on This device; an older shell without it allows all. */
    private boolean personAllows(String channel) {
        try {
            return dev.daysidestation.dayside.shellkit.NotificationChoices.allows(context, channel);
        } catch (LinkageError olderShell) {
            return true;
        }
    }

    /** A channel or its family turned off in Settings: nothing would show. */
    private static boolean blocked(NotificationManager m, String channel, String group) {
        NotificationChannel ch = m.getNotificationChannel(channel);
        if (ch != null && ch.getImportance() == NotificationManager.IMPORTANCE_NONE) return true;
        if (Build.VERSION.SDK_INT >= 28) {
            NotificationChannelGroup g = m.getNotificationChannelGroup(group);
            return g != null && g.isBlocked();
        }
        return false;
    }

    /** The screen on for WAKE_MS. Honoured at targetSdk 33 (ignored from 34, where wake must become a full-screen card). */
    @SuppressWarnings("deprecation")
    private void wake() {
        Object pm = context.getSystemService(Context.POWER_SERVICE);
        if (!(pm instanceof PowerManager)) return;
        try {
            PowerManager.WakeLock lock = ((PowerManager) pm).newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK
                    | PowerManager.ACQUIRE_CAUSES_WAKEUP | PowerManager.ON_AFTER_RELEASE, "Dayside:push-wake");
            lock.setReferenceCounted(false);
            lock.acquire(WAKE_MS);
        } catch (RuntimeException refused) {
            // No wake lock: the card still shows.
        }
    }

    private void vibrate(String pattern, boolean critical) {
        long[] waveform = VibrationCatalog.waveform(pattern);
        Object v = context.getSystemService(Context.VIBRATOR_SERVICE);
        if (waveform == null || !(v instanceof Vibrator) || !((Vibrator) v).hasVibrator()) return;
        AudioAttributes usage = new AudioAttributes.Builder()
                .setUsage(critical ? AudioAttributes.USAGE_ALARM : AudioAttributes.USAGE_NOTIFICATION_EVENT).build();
        try {
            ((Vibrator) v).vibrate(VibrationEffect.createWaveform(waveform, -1), usage);
        } catch (RuntimeException refused) {
            // No vibration: the card still shows.
        }
    }

    @Override public void cancel(String id) {
        closeView(id);
        NotificationManager m = manager();
        if (m == null) return;
        for (StatusBarNotification s : m.getActiveNotifications()) {
            if (id.equals(s.getNotification().extras.getString(EXTRA_ID))) m.cancel(s.getTag(), s.getId());
        }
    }

    @Override public void dismiss(String tag) {
        String key = androidTag("", tag);
        closeView(key);
        NotificationManager m = manager();
        if (m != null) m.cancel(key, ANDROID_ID);
    }

    private void closeView(String idOrKey) {
        if (!viewInstalled) return;
        AttentionActivity.close(idOrKey);
    }

    /** One card per tag; a push without a tag is its own card. */
    static String androidTag(String id, String tag) {
        return tag != null && !tag.isEmpty() && !"null".equals(tag) ? "push-tag:" + tag : "push-id:" + id;
    }

    /** This app's link to a page of the site, with this install's key; null when it cannot be made. */
    private String linkTo(String deepLink) {
        if (deepLink == null || !deepLink.startsWith("/") || deepLink.startsWith("//")) return null;
        try {
            String link = "dayside://open?path=" + URLEncoder.encode(deepLink, "UTF-8");
            String key = installKey.get();
            return key != null && !key.isEmpty() ? link + "#k=" + key : link;
        } catch (Exception unencodable) {
            return null;
        }
    }

    /** A backend path as an address the view can load; null without a backend address. */
    private String absolute(String path) {
        String base = baseUrl.get();
        if (base == null || base.isEmpty()) return null;
        return base.replaceAll("/+$", "") + path;
    }

    /** A page of the site through the link activity; null: open the app. */
    private Intent tapIntent(String deepLink) {
        String link = linkTo(deepLink);
        if (link != null) return new Intent(Intent.ACTION_VIEW, Uri.parse(link)).setPackage(context.getPackageName());
        return context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
    }

    private static String clip(String s, int max) {
        return s.length() > max ? s.substring(0, max) : s;
    }
}
