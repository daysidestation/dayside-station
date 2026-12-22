package dev.daysidestation.dayside.cap.pushreceiver;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/**
 * Pushes while the phone projects to Android Auto (push-standard "In the car"). Each push
 * names what it does in the car ({@code car.mode}):
 *
 *   speak  posted as a message from Dayside in its own conversation, which Android Auto
 *          reads aloud and lets the driver answer by voice (CarMessenger)
 *   hold   not shown while driving; kept here, and summed up in one card when the drive ends
 *   never  shown on the phone as always
 *
 * Off the car every push goes to the phone renderer as before. A held push is acked
 * (rendered "held") so Home Assistant does not show it instead. Held pushes live in the
 * payload state, so a drive that ends after the process restarted still gets its summary.
 */
final class CarRouter implements PushRenderer {
    static final String SPEAK = "speak";
    static final String HOLD = "hold";
    static final String NEVER = "never";
    static final String STATE_FILE = "car-held.json";
    static final int MAX_HELD = 30;
    static final String SUMMARY_TAG = "car-summary";

    /** Posts a spoken message to the car conversation; answers whether it appeared. */
    interface Messenger {
        boolean speak(JSONObject notification);
    }

    private final PushRenderer phone;
    private final Messenger car;
    private final BooleanSupplier projecting;
    private final File state;
    private final Consumer<String> log;

    CarRouter(PushRenderer phone, Messenger car, BooleanSupplier projecting, File state, Consumer<String> log) {
        this.phone = phone;
        this.car = car;
        this.projecting = projecting;
        this.state = state;
        this.log = log;
    }

    /** What the push does now: its own mode while projecting, the phone otherwise. */
    static String route(JSONObject n, boolean projecting) {
        if (!projecting) return NEVER;
        JSONObject c = n.optJSONObject("car");
        String mode = c == null ? HOLD : c.optString("mode", HOLD);
        if (SPEAK.equals(mode)) {
            String spoken = c.isNull("spoken") ? "" : c.optString("spoken", "");
            return spoken.trim().isEmpty() ? HOLD : SPEAK;
        }
        return NEVER.equals(mode) ? NEVER : HOLD;
    }

    @Override public Result post(JSONObject n) {
        String route = route(n, projecting.getAsBoolean());
        if (SPEAK.equals(route)) {
            if (car.speak(n)) return new Result(true, "car", "car", null);
            // The car message could not be posted: the phone shows it as usual.
            log.accept("car: message " + n.optString("id") + " not posted, shown on the phone");
            return phone.post(n);
        }
        if (HOLD.equals(route)) {
            hold(n);
            return new Result(true, "held", "car", "driving");
        }
        return phone.post(n);
    }

    /** The drive ended: one card for what was held, then nothing is held. */
    void projectionEnded() {
        JSONArray held = readHeld();
        if (held.length() == 0) return;
        try {
            phone.post(summary(held));
        } catch (RuntimeException failed) {
            log.accept("car: summary not shown: " + failed.getClass().getSimpleName());
        }
        writeHeld(new JSONArray());
        log.accept("car: drive ended, " + held.length() + " held");
    }

    /** The card for what was held: a count, then the newest titles. */
    static JSONObject summary(JSONArray held) {
        int n = held.length();
        StringBuilder body = new StringBuilder();
        for (int i = n - 1; i >= 0 && i >= n - 5; i--) {
            String title = held.optJSONObject(i) == null ? "" : held.optJSONObject(i).optString("title", "");
            if (title.isEmpty()) continue;
            if (body.length() > 0) body.append('\n');
            body.append(title);
        }
        if (n > 5) body.append('\n').append("and ").append(n - 5).append(" more");
        try {
            return new JSONObject()
                    .put("id", "car-summary-" + System.currentTimeMillis())
                    .put("title", n == 1 ? "1 update while you drove" : n + " updates while you drove")
                    .put("body", body.toString())
                    .put("presentation", new JSONObject().put("tag", SUMMARY_TAG).put("channel", "Dayside").put("importance", "default"))
                    .put("attention", new JSONObject().put("level", "passive"));
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private void hold(JSONObject n) {
        JSONArray held = readHeld();
        JSONArray kept = new JSONArray();
        int from = Math.max(0, held.length() - (MAX_HELD - 1));
        for (int i = from; i < held.length(); i++) kept.put(held.opt(i));
        try {
            kept.put(new JSONObject().put("id", n.optString("id")).put("title", n.optString("title", "")));
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
        writeHeld(kept);
    }

    JSONArray readHeld() {
        try {
            if (!state.exists()) return new JSONArray();
            return new JSONArray(new String(Files.readAllBytes(state.toPath()), StandardCharsets.UTF_8));
        } catch (IOException | JSONException unreadable) {
            return new JSONArray();
        }
    }

    private void writeHeld(JSONArray held) {
        try {
            File parent = state.getParentFile();
            if (parent != null) parent.mkdirs();
            Files.write(state.toPath(), held.toString().getBytes(StandardCharsets.UTF_8));
        } catch (IOException failed) {
            log.accept("car: held list not saved: " + failed.getClass().getSimpleName());
        }
    }

    @Override public void cancel(String id) { phone.cancel(id); }

    @Override public void dismiss(String tag) { phone.dismiss(tag); }

    @Override public void outcome(String tag, String notificationId, String text) { phone.outcome(tag, notificationId, text); }

    @Override public void restore(String tag) { phone.restore(tag); }
}
