package dev.daysidestation.dayside.cap.pushreceiver;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.app.RemoteInput;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.function.Consumer;

/**
 * The "Dayside" conversation Android Auto reads aloud: one MessagingStyle notification,
 * updated in place, holding the drive's last few messages. Each message from home carries
 * the reply nonce its push brought (car.reply); the Reply action sends the driver's words
 * to the shell's CarReplyReceiver, which hands them to the payload to sign and send
 * (CarReplyPresser). Android Auto lists a messaging notification only with a Reply and a
 * Mark-as-read action, each with its semantic action and no user interface.
 * Made only on Android 9 and later (PushReceiverCapability).
 */
@android.annotation.TargetApi(28)
final class AndroidCarMessenger implements CarRouter.Messenger, CarPort.Conversation {
    static final String CHANNEL = "dayside-car";
    static final String TAG = "car:dayside";
    static final int ANDROID_ID = 0x0CA4;
    static final String RECEIVER = "dev.daysidestation.dayside.cap.pushreceiver.shell.CarReplyReceiver";
    static final String REPLY_KEY = "car_reply";
    static final String EXTRA_OP = "op";
    static final String EXTRA_ID = "notificationId";
    static final String EXTRA_NONCE_ID = "nonceId";
    static final String EXTRA_NONCE = "nonce";
    private static final int HISTORY = 6;

    private static final class Line {
        final String text;
        final long at;
        final boolean fromHome;

        Line(String text, long at, boolean fromHome) {
            this.text = text;
            this.at = at;
            this.fromHome = fromHome;
        }
    }

    private final Context context;
    private final Consumer<String> log;
    private final Deque<Line> lines = new ArrayDeque<>();
    private final Person home;
    private final Person driver;
    private JSONObject lastReply;
    private String lastId;

    AndroidCarMessenger(Context context, Consumer<String> log) {
        this.context = context;
        this.log = log;
        this.home = new Person.Builder().setName("Dayside").setKey("dayside").build();
        this.driver = new Person.Builder().setName("You").setKey("you").build();
    }

    @Override public synchronized boolean speak(JSONObject n) {
        JSONObject car = n.optJSONObject("car");
        String spoken = car == null || car.isNull("spoken") ? "" : car.optString("spoken", "").trim();
        if (spoken.isEmpty()) return false;
        add(new Line(spoken, System.currentTimeMillis(), true));
        lastId = n.optString("id", "");
        lastReply = car.optJSONObject("reply");
        return show(true);
    }

    /** The driver's words, shown as sent while home answers. */
    @Override public synchronized void replied(String text) {
        add(new Line(text, System.currentTimeMillis(), false));
        show(false);
    }

    /** A line from this phone itself (a reply that could not be sent). */
    @Override public synchronized void note(String text) {
        add(new Line(text, System.currentTimeMillis(), true));
        show(false);
    }

    /** Mark as read: the conversation goes, and the next message starts a new one. */
    @Override public synchronized void read() {
        lines.clear();
        NotificationManager m = context.getSystemService(NotificationManager.class);
        if (m != null) m.cancel(TAG, ANDROID_ID);
    }

    private void add(Line line) {
        lines.addLast(line);
        while (lines.size() > HISTORY) lines.removeFirst();
    }

    private boolean show(boolean alert) {
        NotificationManager m = context.getSystemService(NotificationManager.class);
        if (m == null || !m.areNotificationsEnabled()) return false;
        try {
            if (!dev.daysidestation.dayside.shellkit.NotificationChoices.allows(context, CHANNEL)) return false;
        } catch (LinkageError olderShell) { /* an older shell has no switch: show */ }
        if (m.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Dayside in the car", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Household messages read aloud while this phone shows Android Auto.");
            m.createNotificationChannel(ch);
        }
        Notification.MessagingStyle style = new Notification.MessagingStyle(driver).setGroupConversation(false);
        for (Line l : lines) style.addMessage(new Notification.MessagingStyle.Message(l.text, l.at, l.fromHome ? home : null));
        int icon = context.getResources().getIdentifier("ic_dayside_small", "drawable", context.getPackageName());
        Notification.Builder b = new Notification.Builder(context, CHANNEL)
                .setSmallIcon(icon != 0 ? icon : android.R.drawable.ic_dialog_info)
                .setStyle(style)
                .setCategory(Notification.CATEGORY_MESSAGE)
                .setOnlyAlertOnce(!alert)
                .setShowWhen(true);
        if (lastReply != null && lastId != null && !lastId.isEmpty()) {
            RemoteInput input = new RemoteInput.Builder(REPLY_KEY).setLabel("Reply to Dayside").build();
            Intent reply = intent("reply")
                    .putExtra(EXTRA_ID, lastId)
                    .putExtra(EXTRA_NONCE_ID, lastReply.optString("nonceId", ""))
                    .putExtra(EXTRA_NONCE, lastReply.optString("nonce", ""));
            // Mutable: the system writes the driver's words into it.
            PendingIntent replyPi = PendingIntent.getBroadcast(context, ("car-reply:" + lastId).hashCode(), reply,
                    PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            Notification.Action.Builder action = new Notification.Action.Builder(null, "Reply", replyPi).addRemoteInput(input);
            semantic(action, Notification.Action.SEMANTIC_ACTION_REPLY);
            b.addAction(action.build());
        } else {
            log.accept("car: message " + lastId + " has no reply nonce, no Reply action");
        }
        PendingIntent readPi = PendingIntent.getBroadcast(context, "car-read".hashCode(), intent("read"),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Action.Builder read = new Notification.Action.Builder(null, "Mark as read", readPi);
        semantic(read, Notification.Action.SEMANTIC_ACTION_MARK_AS_READ);
        b.addAction(read.build());
        m.notify(TAG, ANDROID_ID, b.build());
        return true;
    }

    private Intent intent(String op) {
        return new Intent("dev.daysidestation.dayside.CAR_" + op.toUpperCase(java.util.Locale.ROOT))
                .setComponent(new ComponentName(context.getPackageName(), RECEIVER))
                .putExtra(EXTRA_OP, op);
    }

    private static void semantic(Notification.Action.Builder a, int action) {
        if (Build.VERSION.SDK_INT >= 28) a.setSemanticAction(action);
        if (Build.VERSION.SDK_INT >= 29) a.setContextual(false);
        // Where NotificationCompat keeps "shows no user interface", which Android Auto reads.
        a.getExtras().putBoolean("android.support.action.showsUserInterface", false);
    }
}
