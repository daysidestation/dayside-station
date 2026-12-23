package dev.daysidestation.dayside.cap.quickinput.shell;

import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Radius;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import android.app.Activity;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.shellkit.ShareHandoff;
import dev.daysidestation.dayside.shellkit.ShellStart;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The share sheet: a link shared from another app, shown as a bottom sheet over it. The shared
 * video's thumbnail, title, channel and length come first (a skeleton until the backend's preview
 * lands; with no preview, the first line of the text), then where it should play (This phone, the
 * live screens, the off ones folded under "Off · N"), the last one used already chosen, and one
 * primary action, "Play on <label>".
 *
 * One tap sends. When the household is reachable the share goes straight to its route (the
 * payload's share-send), and Now playing opens on the job it got (ShareHandoff). When it is not,
 * the text goes into the same private quick-input queue a typed note uses, and the sheet says
 * "Saved · sending when online". A share the backend refuses (too old, not a video) is said in
 * plain words and the sheet stays open. Nothing is sent until the owner taps.
 *
 * Exported, with no permission: the share sheet starts it for whatever app the owner is
 * sharing from, and no permission exists that only the share sheet holds. It takes plain text
 * only. The state is {@link ShareSheetState}; this class draws it.
 */
public class ShareActivity extends Activity {
    /** How long a cold start may take before the payload answers. */
    /** Once the payload is up, how long its account binding and answer may take. */
    static final long READY_WAIT_MS = 8000;

    /** How long the preview may take before the sheet settles on the text's first line. */
    static final long PREVIEW_WAIT_MS = 3500;
    /** How long the sheet listens for the payload's preview: past its own fallback, so a late (cold playlist) card still lands. */
    static final long PREVIEW_LISTEN_MS = 9000;
    /**
     * How long the destinations call may take: the payload's worst case (its targets request
     * 3 s, then its live-screen check 3 s) and a margin. A slower answer is the fallback list.
     */
    static final long DESTINATIONS_WAIT_MS = 12_000;

    /** Sends run here, never interrupted: a sheet closing or recreated does not stop one that is out. */
    private static final ExecutorService SENDS = Executors.newSingleThreadExecutor(task -> {
        Thread thread = new Thread(task, "Dayside-share-send");
        thread.setDaemon(true);
        return thread;
    });

    private final java.util.function.Consumer<ShareSender.Plan> sendWatcher = this::sendEnded;
    private String sendKey;

    private final ExecutorService worker = Executors.newFixedThreadPool(3, task -> {
        Thread thread = new Thread(task, "Dayside-share");
        thread.setDaemon(true);
        return thread;
    });
    private final Handler main = new Handler(Looper.getMainLooper());
    private LinearLayout layout;
    private String text;
    private String owner;
    private ShareSheetState state;
    private ShareSheetState.Meeting meeting;
    private static final ShareSheetState.Meeting.Port MEETINGS =
            request -> PayloadPort.named(MemoFiles.PORT).call(request.toString(), 0);
    private String status = "Getting ready…";
    private boolean offOpen;
    private Bitmap thumbnail;
    private String thumbnailFor;

    /** Where a destination stands in the sheet's list (the payload's ShareDestinations groups). */
    enum Group {
        PHONE, AVAILABLE, OFF;

        static Group of(String word) {
            if ("phone".equals(word)) return PHONE;
            if ("off".equals(word)) return OFF;
            return AVAILABLE;
        }
    }

    /** One place a share may go. */
    static final class Target {
        final String id;
        final String label;
        final String deviceId;
        final Group group;
        /** The registry's device type, for an icon; "" when unknown. */
        final String type;
        /** The one the sheet starts on: the last one used, else the default. */
        final boolean preselected;
        Target(String id, String label) { this(id, label, Group.AVAILABLE, "", false); }
        Target(String id, String label, Group group, String type, boolean preselected) {
            this(id, label, group, type, preselected, "");
        }
        Target(String id, String label, Group group, String type, boolean preselected, String deviceId) {
            this.deviceId = deviceId;
            this.id = id;
            this.label = label;
            this.group = group;
            this.type = type;
            this.preselected = preselected;
        }
    }

    static ShareSheetState.Meeting meeting(String extraText, String subject) {
        ZoomInvite invite = ZoomInvite.classify(extraText == null || extraText.trim().isEmpty() ? subject : extraText);
        return "other".equals(invite.kind) ? null : new ShareSheetState.Meeting(invite);
    }

    /** The text a share carries, within the intake's limit, or null when there is none. */
    static String sharedText(String extraText, String subject) {
        String body = extraText != null && !extraText.trim().isEmpty() ? extraText
                : (subject != null && !subject.trim().isEmpty() ? subject : null);
        if (body == null) return null;
        if (TextDraft.body(body) != null) return body;
        // Over the limit: keep the start (a link comes first or near it).
        int take = TextDraft.accepted(0, body, 0, body.length(), TextDraft.MAX_BYTES);
        String cut = body.substring(0, take);
        return TextDraft.body(cut) == null ? null : cut;
    }

    /**
     * The payload's answer to share-destinations, read in full: This phone first, then the
     * available screens, then the off ones, each with its group and whether it is preselected.
     * An older answer (share-targets: ids and labels) reads as all available. Empty when the
     * payload refused or the answer is not one.
     */
    static List<Target> destinations(String answer) {
        List<Target> out = new ArrayList<>();
        try {
            JSONObject reply = new JSONObject(answer);
            if (!reply.optBoolean("ok")) return out;
            JSONArray list = reply.optJSONArray("destinations");
            boolean old = list == null;
            if (old) list = reply.optJSONArray("targets");
            for (int i = 0; list != null && i < list.length(); i++) {
                JSONObject t = list.optJSONObject(i);
                String id = t == null ? null : MemoFiles.dest(t.optString("id"));
                String label = t == null ? null : MemoFiles.label(t.optString("label"));
                if (id == null) continue;
                out.add(new Target(id, label == null ? id : label, old ? Group.AVAILABLE : Group.of(t.optString("group")),
                        old ? "" : t.optString("type"), !old && t.optBoolean("preselected"), t.optString("deviceId", "")));
            }
        } catch (org.json.JSONException unreadable) {
            out.clear();
        }
        return out;
    }

    /** "live" for a fresh list; anything else (the cache, the device file's line, an older answer) is a kept one. */
    static String sourceOf(String answer) {
        try {
            JSONObject reply = new JSONObject(answer);
            return reply.has("destinations") ? reply.optString("source", "live") : "cache";
        } catch (org.json.JSONException unreadable) {
            return "cache";
        }
    }

    static int offCount(List<Target> list) {
        int n = 0;
        for (Target t : list) if (t.group == Group.OFF) n++;
        return n;
    }

    /**
     * What stands in when the destinations did not come: This phone, and the device file's "share"
     * line (which queues the share to send when online), the second one chosen.
     */
    static List<Target> fallbackList() {
        List<Target> out = new ArrayList<>();
        out.add(new Target("phone", "This phone", Group.PHONE, "", false));
        out.add(new Target("share", "Default screen", Group.AVAILABLE, "", true));
        return out;
    }

    /** A decoded picture this big is refused (about 12 million pixels, however it is shaped), and one with no size. */
    static boolean thumbnailTooBig(int width, int height) {
        if (width <= 0 || height <= 0) return true;
        return (long) width * height > 12_000_000L;
    }

    /** The sample size that brings the picture to about 480 on its larger side. */
    static int thumbnailSample(int width, int height) {
        return Math.max(1, Math.max(width, height) / 480);
    }

    /** The primary action's words: where it plays. */
    static String playLabel(Target t) {
        if (t.group == Group.PHONE) return "Play on this phone";
        // The device file's own "share" line is the household's default screen, not a screen named Share.
        if ("share".equals(t.id)) return "Play on the default screen";
        return "Play on " + t.label;
    }

    /** What Now playing is handed as the share's by-line: the channel, then the provider ("A Channel · YouTube"). */
    static String handoffChannel(String channel, String provider) {
        String c = channel == null ? "" : channel.trim();
        String p = provider == null ? "" : provider.trim();
        if (!p.isEmpty()) p = p.equalsIgnoreCase("youtube") ? "YouTube" : p.substring(0, 1).toUpperCase(java.util.Locale.ROOT) + p.substring(1);
        return c.isEmpty() ? p : p.isEmpty() ? c : c + " \u00b7 " + p;
    }

    /** 754 as "12:34", 3723 as "1:02:03"; "" for no length. */
    static String duration(int sec) {
        if (sec <= 0) return "";
        int h = sec / 3600, m = sec % 3600 / 60, s = sec % 60;
        return h > 0 ? String.format(java.util.Locale.ROOT, "%d:%02d:%02d", h, m, s) : String.format(java.util.Locale.ROOT, "%d:%02d", m, s);
    }

    /** The preview's second line: the channel and the length. */
    static String byline(String channel, int durationSec) {
        String c = channel == null ? "" : channel.trim(), d = duration(durationSec);
        if (c.isEmpty()) return d;
        return d.isEmpty() ? c : c + " · " + d;
    }

    /** What a refused or failed share says, in plain words. */
    static String failureWords(String reason) {
        if ("stale".equals(reason)) return "That link is too old to play";
        if ("no_video".equals(reason) || "unusable".equals(reason)) return "That isn’t a video link";
        if ("not_castable".equals(reason)) return "That can\u2019t be played on a screen";
        if ("needs_connection".equals(reason)) return "This phone needs a connection to play it";
        if ("phone_unsupported".equals(reason)) return "This phone isn’t supported by the server yet";
        return "Couldn’t send that. Try again.";
    }

    @Override protected void attachBaseContext(android.content.Context base) {
        super.attachBaseContext(DaysideTheme.wrap(base));
    }

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        dev.daysidestation.dayside.shellkit.UiTelemetry.install(this);
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false);
        // The header inside the sheet is the question, not the activity label the system lists under the app's name.
        setTitle(getString(R.string.share_header));
        Intent intent = getIntent();
        boolean plainText = intent != null && Intent.ACTION_SEND.equals(intent.getAction())
                && intent.getType() != null && intent.getType().startsWith("text/");
        String body = plainText ? stringExtra(intent, Intent.EXTRA_TEXT) : null;
        String subject = plainText ? stringExtra(intent, Intent.EXTRA_SUBJECT) : null;
        meeting = (ShareSheetState.Meeting) getLastNonConfigurationInstance();
        if (meeting == null) meeting = meeting(body, subject);
        if (meeting != null) {
            intent.removeExtra(Intent.EXTRA_TEXT);
            intent.removeExtra(Intent.EXTRA_SUBJECT);
            intent.setClipData(null);
            String active = CaptureScope.current();
            if (active != null) meeting.bind(active);
            state = meeting.state;
            build();
            render();
            if (meeting.pending != null) watchMeeting();
            else if (meeting.message == null && state.destinationsState() == ShareSheetState.Destinations.LOADING) {
                ShellStart.ensure(this);
                worker.execute(this::load);
            }
            return;
        }
        text = sharedText(body, subject);
        if (text == null) {
            say("Nothing to share");
            finish();
            return;
        }
        state = new ShareSheetState(System::currentTimeMillis, PREVIEW_WAIT_MS);
        build();
        render();
        ShellStart.ensure(this);
        worker.execute(this::load);
        main.postDelayed(this::tick, PREVIEW_WAIT_MS + 50);
    }

    private static String stringExtra(Intent intent, String name) {
        CharSequence value = intent.getCharSequenceExtra(name);
        return value == null ? null : value.toString();
    }

    private void build() {
        DaysideTheme t = DaysideTheme.of(this);
        layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        int pad = CaptureUi.dp(this, 20);
        layout.setPadding(pad, CaptureUi.dp(this, 12), pad, pad / 2);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(layout);
        setContentView(scroll);
        android.view.Window w = getWindow();
        float r = t.radius(Radius.LARGE);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(t.surface);
        bg.setCornerRadii(new float[] { r, r, r, r, 0, 0, 0, 0 });
        w.setBackgroundDrawable(bg);
        w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        w.setGravity(Gravity.BOTTOM);
    }

    // ── loading ───────────────────────────────────────────────────────────────

    private boolean fatal;

    /**
     * Waits for the payload (a cold start loads it, as long as the loader gives it), then for its
     * account binding, then asks for the preview and where shares may go, together.
     */
    private void load() {
        if (!dev.daysidestation.dayside.shellkit.PayloadReady.now(MemoFiles.PORT).ready()) {
            main.post(() -> { status = dev.daysidestation.dayside.shellkit.PayloadReady.STARTING; render(); });
        }
        dev.daysidestation.dayside.shellkit.PayloadReady.Answer up = dev.daysidestation.dayside.shellkit.PayloadReady.await(MemoFiles.PORT);
        if (!up.ready()) {
            main.post(() -> stop(up.state == dev.daysidestation.dayside.shellkit.PayloadReady.State.FAILED ? up.words()
                    : "Still starting up. Share again in a moment."));
            return;
        }
        long until = System.currentTimeMillis() + READY_WAIT_MS;
        String who = null;
        while (who == null && System.currentTimeMillis() < until) {
            who = CaptureScope.current();
            if (who == null) {
                try { Thread.sleep(150); } catch (InterruptedException cancelled) { return; }
            }
        }
        if (who == null) {
            main.post(() -> stop("Sharing isn’t set up on this phone yet."));
            return;
        }
        final String scope = who;
        if (meeting != null) {
            String shortcut = getIntent().getStringExtra(Intent.EXTRA_SHORTCUT_ID);
            Runnable apply = meeting.load(scope, shortcut, MEETINGS);
            main.post(() -> {
                if (isFinishing() || isDestroyed()) return;
                apply.run();
                render();
            });
            return;
        }
        main.post(() -> {
            if (isFinishing() || isDestroyed()) return;
            owner = scope;
            // One preview per sheet, and a send already out for this share (a recreated sheet) is shown as sending.
            if (state.previewAsk()) {
                try { worker.execute(() -> loadPreview(scope)); } catch (RuntimeException closed) { /* closing */ }
            }
            resumeIfSending();
        });
        List<Target> found = new ArrayList<>();
        String source = "live";
        // A slow or failed answer is asked for once more, then the fallback stands in: never a dead end.
        for (int attempt = 0; attempt < 2 && found.isEmpty(); attempt++) {
            try {
                String request = new JSONObject().put("op", "share-destinations").put("owner", scope).toString();
                String answer = PayloadPort.named(MemoFiles.PORT).call(request, attempt == 0 ? DESTINATIONS_WAIT_MS : 4000);
                found = destinations(answer);
                source = sourceOf(answer);
            } catch (Exception unavailable) {
                found = new ArrayList<>();
            }
        }
        final List<Target> list = found;
        final String how = source;
        main.post(() -> {
            if (isFinishing() || isDestroyed()) return;
            if (list.isEmpty()) { if (state.destinationsTimedOut()) render(); return; }
            if (state.destinationsLoaded(list, how)) {
                render();
                if ("live".equals(how)) DirectSharePublisher.publish(getApplicationContext(), list);
                goDirect(list);
            }
        });
    }

    private boolean routed(ShareAnswers.Preview got) {
        state.previewRoute(got.castable, got.destinationId, got.destinationLabel);
        if ("playlist".equals(got.kind) && got.failure != null) state.previewPlaylistFailed(got.message);
        else if ("playlist".equals(got.kind)) state.previewPlaylist(true, got.title, got.count, got.capped, got.note);
        else if (got.playlistCount > 0) state.previewPlaylist(false, got.playlistTitle, got.playlistCount, false, null);
        if (!got.castable) {
            state.previewFailed();
            return true;
        }
        return state.previewArrived(got.title, got.channel, got.thumbnail, got.durationSec, got.provider);
    }

    private void loadPreview(String scope) {
        ShareAnswers.Preview p = null;
        try {
            String request = new JSONObject().put("op", "share-preview").put("owner", scope).put("text", text).toString();
            p = ShareAnswers.preview(PayloadPort.named(MemoFiles.PORT).call(request, PREVIEW_LISTEN_MS));
        } catch (Exception unavailable) {
            p = null;
        }
        final ShareAnswers.Preview got = p;
        main.post(() -> {
            if (isFinishing() || isDestroyed()) return;
            boolean changed = got == null ? state.previewFailed()
                    : routed(got);
            if (changed) render();
        });
    }

    /** A tap on a screen in the share sheet's top row: that screen is chosen and the share goes at once (no destination list). */
    private void goDirect(List<Target> list) {
        if (directDone) return;
        String id = getIntent() == null ? null : getIntent().getStringExtra(Intent.EXTRA_SHORTCUT_ID);
        if (id == null) return;
        // Text no screen can play never goes straight to one: the sheet offers the Journal (or waits for its preview).
        ShareDecision.Route route = state.route(text);
        if (route == ShareDecision.Route.JOURNAL || (route == ShareDecision.Route.UNDECIDED && !ShareDecision.youtubeLink(text))) return;
        directDone = true;
        Target target = DirectShare.resolve(id, list);
        // A screen that is gone (or an id that is not ours) is the full sheet, as if it had been opened from the list.
        if (target == null || !state.choose(target.id)) { dev.daysidestation.dayside.shellkit.UiTelemetry.event("Share", "share.direct_unknown", new JSONObject()); return; }
        dev.daysidestation.dayside.shellkit.UiTelemetry.event("Share", "share.direct", new JSONObject());
        send();
    }

    private boolean directDone;

    private void tick() {
        if (isFinishing() || isDestroyed()) return;
        if (state.tick()) render();
    }

    private void stop(String words) {
        if (isFinishing() || isDestroyed()) return;
        fatal = true;
        status = words;
        state.previewFailed();
        render();
    }

    // ── drawing ───────────────────────────────────────────────────────────────

    private void render() {
        if (layout == null || isFinishing() || isDestroyed()) return;
        DaysideTheme t = DaysideTheme.of(this);
        layout.removeAllViews();
        if (meeting != null) {
            setTitle("Join Zoom");
            String words = fatal ? status : meeting.message;
            if (meeting.owner != null && !CaptureScope.currentIs(meeting.owner)) {
                meeting.dismiss();
                words = meeting.message = "Account changed. Share again.";
            }
            if (words != null || state.destinationsState() == ShareSheetState.Destinations.LOADING) {
                layout.addView(CaptureUi.text(this, words == null ? status : words, Type.BODY, t.inkMuted, false));
            } else {
                addDestinations(t);
                addPrimary(t);
            }
            if (state.send() != ShareSheetState.Send.SENDING || words != null) addCancel();
            return;
        }
        // The sheet's question follows where the share can go: "Play on…" for a video, "Save to Journal" for text.
        setTitle(state.route(text) == ShareDecision.Route.JOURNAL ? ShareDecision.saveWords(state.journalLabel()) : getString(R.string.share_header));
        layout.addView(previewBlock(t));
        if (state.hasPlaylist() && !state.isPlaylistLink()) addScopeSwitch(t);
        if (fatal) {
            layout.addView(spaced(CaptureUi.text(this, status, Type.BODY, t.inkMuted, false), 16));
            addCancel();
            return;
        }
        if (state.route(text) == ShareDecision.Route.JOURNAL) {
            // Not a video a screen can play: one action, saving it to the Journal; no screens list.
            String label = state.journalLabel();
            if (state.send() == ShareSheetState.Send.FAILED) {
                TextView why = CaptureUi.text(this, ShareDecision.failedWords(label, state.failure()), Type.BODY, t.attention, true);
                why.setContentDescription(ShareDecision.failedWords(label, state.failure()));
                layout.addView(spaced(why, 12));
            }
            if (!state.journalConfigured()) {
                layout.addView(spaced(CaptureUi.text(this, "Can\u2019t play this on a screen", Type.BODY, t.inkMuted, false), 16));
                addCancel();
                return;
            }
            boolean busy = state.send() == ShareSheetState.Send.SENDING;
            String words = busy ? "Saving\u2026" : ShareDecision.saveWords(label);
            TextView primary = CaptureUi.primary(this, words);
            boolean live = !busy && state.canSend();
            primary.setAlpha(live ? 1f : 0.5f);
            primary.setEnabled(live);
            primary.setContentDescription(words);
            primary.setOnClickListener(v -> send());
            dev.daysidestation.dayside.shellkit.UiTelemetry.tag(primary, "share.save_journal");
            layout.addView(spaced(primary, 16));
            setFinishOnTouchOutside(!busy);
            if (!busy) addCancel();
            return;
        }
        if (state.destinationsState() == ShareSheetState.Destinations.LOADING) {
            layout.addView(spaced(CaptureUi.text(this, status, Type.BODY, t.inkMuted, false), 16));
        } else {
            addDestinations(t);
            if (state.destinationsState() == ShareSheetState.Destinations.OFFLINE_CACHE) {
                layout.addView(spaced(CaptureUi.text(this, "Can’t reach home. This list is from last time.", Type.LABEL, t.inkMuted, false), 8));
            }
        }
        if (state.send() == ShareSheetState.Send.FAILED) {
            TextView why = CaptureUi.text(this, failureWords(state.failure()), Type.BODY, t.attention, true);
            why.setContentDescription(failureWords(state.failure()));
            layout.addView(spaced(why, 12));
        }
        addPrimary(t);
        // Nothing to cancel once the send is out: it goes on whatever the sheet does.
        boolean sending = state.send() == ShareSheetState.Send.SENDING;
        setFinishOnTouchOutside(!sending);
        if (!sending) addCancel();
    }

    private View spaced(View v, int topDp) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = CaptureUi.dp(this, topDp);
        v.setLayoutParams(lp);
        return v;
    }

    private View previewBlock(DaysideTheme t) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        ShareSheetState.Preview kind = state.preview();
        // No preview (yet, or ever): a quiet name and the picture YouTube serves for its id, never the link text.
        final PreviewFallback quiet = PreviewFallback.of(text);
        final String thumbUrl = kind == ShareSheetState.Preview.READY ? state.thumbnail() : kind == ShareSheetState.Preview.NONE ? quiet.thumbnail : null;
        int w = CaptureUi.dp(this, 120), h = CaptureUi.dp(this, 68);
        ImageView thumb = new ImageView(this);
        thumb.setScaleType(ImageView.ScaleType.CENTER_CROP);
        GradientDrawable fill = DaysideTheme.round(t.surfaceVariant, t.radius(Radius.SMALL));
        thumb.setBackground(fill);
        thumb.setClipToOutline(true);
        thumb.setContentDescription("Video thumbnail");
        thumb.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        if (thumbUrl != null && thumbnail != null && thumbUrl.equals(thumbnailFor)) {
            thumb.setImageBitmap(thumbnail);
        }
        if (state.route(text) != ShareDecision.Route.JOURNAL) row.addView(thumb, new LinearLayout.LayoutParams(w, h));
        LinearLayout words = new LinearLayout(this);
        words.setOrientation(LinearLayout.VERTICAL);
        words.setPaddingRelative(CaptureUi.dp(this, state.route(text) == ShareDecision.Route.JOURNAL ? 0 : 14), 0, 0, 0);
        if (kind == ShareSheetState.Preview.LOADING) {
            words.addView(bar(t, 0, 16));
            words.addView(spaced(bar(t, 0.6f, 12), 8));
            words.setContentDescription("Loading the video’s details");
        } else {
            String title = state.route(text) == ShareDecision.Route.JOURNAL ? ShareDecision.cardTitle(state.title(), text)
                    : state.title() != null ? state.title() : quiet.title;
            TextView name = CaptureUi.text(this, title, Type.BODY, t.ink, true);
            name.setMaxLines(2);
            name.setEllipsize(android.text.TextUtils.TruncateAt.END);
            words.addView(name);
            String by = byline(state.channel(), state.durationSec());
            String plLine = state.playlistLine();
            if (!plLine.isEmpty()) by = by.isEmpty() ? plLine : (state.isPlaylistLink() ? plLine : by + "\n" + plLine);
            if (!by.isEmpty()) {
                TextView sub = CaptureUi.text(this, by, Type.LABEL, t.inkMuted, false);
                sub.setMaxLines(3);
                sub.setEllipsize(android.text.TextUtils.TruncateAt.END);
                words.addView(sub);
            }
        }
        row.addView(words, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        if (thumbUrl != null && !thumbUrl.equals(thumbnailFor)) loadThumbnail(thumbUrl);
        return row;
    }

    /** A skeleton line: a muted bar, full width or a fraction of it. */
    private View bar(DaysideTheme t, float fraction, int heightDp) {
        View bar = new View(this);
        bar.setBackground(DaysideTheme.round(t.surfaceVariant, CaptureUi.dp(this, 4)));
        int width = fraction <= 0 ? ViewGroup.LayoutParams.MATCH_PARENT : Math.round(CaptureUi.dp(this, 160) * fraction);
        bar.setLayoutParams(new LinearLayout.LayoutParams(width, CaptureUi.dp(this, heightDp)));
        bar.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        return bar;
    }

    /** A video shared from inside a playlist: a two-way switch, "Whole playlist" (the default) or "Just this video". */
    private void addScopeSwitch(DaysideTheme t) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        for (final PlaylistCard.Scope option : PlaylistCard.Scope.values()) {
            boolean on = state.scope() == option;
            TextView chip = CaptureUi.text(this, PlaylistCard.scopeWords(option), Type.LABEL, on ? t.primary : t.inkMuted, on);
            chip.setPadding(CaptureUi.dp(this, 14), CaptureUi.dp(this, 8), CaptureUi.dp(this, 14), CaptureUi.dp(this, 8));
            chip.setSelected(on);
            chip.setContentDescription(PlaylistCard.scopeWords(option) + (on ? ", selected" : ""));
            chip.setOnClickListener(v -> { if (state.chooseScope(option)) render(); });
            row.addView(chip);
        }
        layout.addView(spaced(row, 10));
    }

    private void addDestinations(DaysideTheme t) {
        List<Target> all = state.targets();
        Target chosen = state.chosen();
        boolean sending = state.send() == ShareSheetState.Send.SENDING;
        List<Target> available = new ArrayList<>(), off = new ArrayList<>();
        Target phone = null;
        for (Target target : all) {
            if (target.group == Group.PHONE) phone = target;
            else if (target.group == Group.OFF) off.add(target);
            else available.add(target);
        }
        LinearLayout list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        if (phone != null) list.addView(destinationRow(t, phone, chosen, sending));
        if (!available.isEmpty()) {
            TextView head = CaptureUi.text(this, "Available", Type.LABEL, t.inkMuted, true);
            head.setPadding(0, CaptureUi.dp(this, 12), 0, CaptureUi.dp(this, 4));
            if (Build.VERSION.SDK_INT >= 28) head.setAccessibilityHeading(true);
            list.addView(head);
            for (Target target : available) list.addView(destinationRow(t, target, chosen, sending));
        }
        if (!off.isEmpty()) {
            boolean open = offOpen || (chosen != null && chosen.group == Group.OFF);
            TextView fold = CaptureUi.text(this, "Off · " + off.size(), Type.BODY, t.inkMuted, false);
            fold.setMinHeight(CaptureUi.dp(this, 48));
            fold.setGravity(Gravity.CENTER_VERTICAL);
            fold.setBackground(t.pressable(null));
            fold.setCompoundDrawablesRelativeWithIntrinsicBounds(0, 0, R.drawable.ic_share_expand, 0);
            fold.setCompoundDrawableTintList(android.content.res.ColorStateList.valueOf(t.inkMuted));
            fold.setContentDescription("Off, " + off.size() + (open ? ", shown" : ", hidden. Show them. A share wakes a screen that is off."));
            fold.setOnClickListener(v -> { offOpen = !offOpen; render(); });
            dev.daysidestation.dayside.shellkit.UiTelemetry.tag(fold, "share.off");
            list.addView(fold);
            if (open) for (Target target : off) list.addView(destinationRow(t, target, chosen, sending));
        }
        layout.addView(spaced(list, 12));
    }

    private int iconFor(Target target) {
        return dev.daysidestation.dayside.shellkit.DeviceTile.icon(target.group == Group.PHONE ? "phone" : target.type, target.label);
    }

    private View destinationRow(DaysideTheme t, Target target, Target chosen, boolean sending) {
        boolean on = chosen != null && chosen.id.equals(target.id);
        // The device tile (shell-kit DeviceTile): the same row as Move to…; Send to has no status, so no line.
        dev.daysidestation.dayside.shellkit.DeviceTile row = new dev.daysidestation.dayside.shellkit.DeviceTile(this, t,
                dev.daysidestation.dayside.shellkit.DeviceTile.Size.ROW, iconFor(target));
        row.bind(dev.daysidestation.dayside.shellkit.DeviceTileModel.idle(target.label));
        row.setCurrent(on);
        if (on) {
            ImageView check = new ImageView(this);
            check.setImageResource(R.drawable.ic_share_check);
            check.setImageTintList(android.content.res.ColorStateList.valueOf(t.primary));
            check.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            row.setEnd(check);
        }
        row.setContentDescription(on ? target.label + ", selected" : playLabel(target));
        row.setClickable(!sending);
        row.setEnabled(!sending);
        row.setOnClickListener(v -> { if (state.choose(target.id)) render(); });
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(row, "share.dest." + (target.group == Group.PHONE ? "phone" : target.id));
        return row;
    }

    private void addPrimary(DaysideTheme t) {
        Target chosen = state.chosen();
        boolean sending = state.send() == ShareSheetState.Send.SENDING;
        String label = sending ? "Sending…" : chosen == null ? "Getting ready…" : playLabel(chosen);
        if (meeting != null) label = sending ? "Opening Zoom…" : chosen == null ? "Choose a room" : "Join on " + chosen.label;
        TextView primary = CaptureUi.primary(this, label);
        boolean live = !sending && state.canSend();
        primary.setAlpha(live ? 1f : 0.5f);
        primary.setEnabled(live);
        primary.setContentDescription(label);
        primary.setOnClickListener(v -> send());
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(primary, "share.send");
        layout.addView(spaced(primary, 16));
    }

    private void addCancel() {
        TextView close = CaptureUi.link(this, meeting != null && meeting.message != null ? "Close" : "Cancel");
        close.setOnClickListener(v -> finish());
        layout.addView(close, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
    }

    /** The first line of what is shared, short: enough to see it is the right thing. */
    static String preview(String shared) {
        String line = shared.trim().split("\\R", 2)[0];
        return line.length() > 80 ? line.substring(0, 79) + "…" : line;
    }

    // ── thumbnail ─────────────────────────────────────────────────────────────

    private void loadThumbnail(String url) {
        thumbnailFor = url;
        thumbnail = null;
        try {
            worker.execute(() -> {
                Bitmap bitmap = fetchThumbnail(url);
                main.post(() -> {
                    if (bitmap == null || isFinishing() || isDestroyed() || !url.equals(thumbnailFor)) return;
                    thumbnail = bitmap;
                    if (state.send() != ShareSheetState.Send.SENT) render();
                });
            });
        } catch (RuntimeException closed) {
            // The sheet is closing.
        }
    }

    /** A small picture from an https address, or null. Never more than 2 MB, and never an address that is not https. */
    static Bitmap fetchThumbnail(String address) {
        if (dev.daysidestation.dayside.shellkit.YoutubeThumb.isYtimg(address)) {
            for (String candidate : dev.daysidestation.dayside.shellkit.YoutubeThumb.candidates(address)) {
                Bitmap b = fetchOne(candidate);
                if (b == null) continue;
                if (dev.daysidestation.dayside.shellkit.YoutubeThumb.letterboxed(candidate, b.getWidth(), b.getHeight())) {
                    int[] box = dev.daysidestation.dayside.shellkit.YoutubeThumb.centreSixteenByNine(b.getWidth(), b.getHeight());
                    b = Bitmap.createBitmap(b, box[0], box[1], box[2], box[3]);
                }
                return b;
            }
            return null;
        }
        return fetchOne(address);
    }

    private static Bitmap fetchOne(String address) {
        if (address == null || !address.regionMatches(true, 0, "https://", 0, 8)) return null;
        java.net.HttpURLConnection c = null;
        try {
            c = (java.net.HttpURLConnection) new java.net.URL(address).openConnection();
            c.setConnectTimeout(4000);
            c.setReadTimeout(4000);
            c.setInstanceFollowRedirects(false);
            if (c.getResponseCode() != 200) return null;
            java.io.ByteArrayOutputStream buffer = new java.io.ByteArrayOutputStream();
            try (java.io.InputStream in = c.getInputStream()) {
                byte[] chunk = new byte[8192];
                int n;
                while ((n = in.read(chunk)) > 0) {
                    buffer.write(chunk, 0, n);
                    if (buffer.size() > 2 * 1024 * 1024) return null;
                }
            }
            byte[] bytes = buffer.toByteArray();
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
            BitmapFactory.Options decode = new BitmapFactory.Options();
            if (thumbnailTooBig(bounds.outWidth, bounds.outHeight)) return null;
            decode.inSampleSize = thumbnailSample(bounds.outWidth, bounds.outHeight);
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, decode);
        } catch (Exception | OutOfMemoryError unavailable) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    // ── sending ───────────────────────────────────────────────────────────────

    private void watchMeeting() {
        java.lang.ref.WeakReference<ShareActivity> sheet = new java.lang.ref.WeakReference<>(this);
        meeting.pending.whenComplete((ignored, failure) -> {
            ShareActivity current = sheet.get();
            if (current != null) current.main.post(current::render);
        });
    }

    private void send() {
        if (meeting != null) {
            if (meeting.submit(CaptureScope.current(), MEETINGS,
                    task -> new Thread(task, "Dayside-meeting").start())) watchMeeting();
            render();
            return;
        }
        if (owner == null || !CaptureScope.currentIs(owner) || !state.canSend()) return;
        final String key = ShareSender.key(owner, text);
        // One send of this share at a time: a second tap, or a recreated sheet, cannot make a second draft.
        if (!ShareSender.begin(key) || !state.beginSend()) return;
        final Target target = state.route(text) == ShareDecision.Route.JOURNAL ? state.journal() : state.chosen();
        final String who = owner;
        // The screen used ranks first from now, and the shortcuts are published again in that order.
        if (state.route(text) != ShareDecision.Route.JOURNAL) {
            DirectSharePublisher.used(getApplicationContext(), target.id);
            DirectSharePublisher.refreshAsync(getApplicationContext());
        }
        final String body = state.bodyToSend(text);
        final ShareAnswers.Preview shown = state.preview() == ShareSheetState.Preview.READY
                ? new ShareAnswers.Preview(state.title(), state.channel(), state.thumbnail(), state.durationSec(), state.provider()) : null;
        sendKey = key;
        ShareSender.watch(key, sendWatcher);
        dev.daysidestation.dayside.shellkit.UiTelemetry.event("Share", "share.send", new JSONObject());
        render();
        final android.content.Context app = getApplicationContext();
        SENDS.execute(() -> {
            ShareSender.Result result = ShareSender.guarded(() -> ShareSender.run(new DraftStore(app, who),
                    (request, waitMs) -> PayloadPort.named(MemoFiles.PORT).call(request, waitMs), who, target.id, target.label, body));
            // The ending does not depend on this sheet: it goes through the application's context.
            new Handler(Looper.getMainLooper()).post(() -> ShareSender.complete(key, result, who, target.id, target.label,
                    ShareHandoff.installed(app), new Finish(app, shown, target.label, body)));
        });
    }

    /** A recreated sheet finding this share's send already out shows it as sending and waits for it. */
    private void resumeIfSending() {
        if (owner == null) return;
        String key = ShareSender.key(owner, text);
        if (!ShareSender.inFlight(key)) return;
        sendKey = key;
        ShareSender.watch(key, sendWatcher);
        if (state.resumeSending()) render();
    }

    /** The send ended while this sheet is up (the effects, Now playing and the toast, were done already). */
    private void sendEnded(ShareSender.Plan plan) {
        if (isFinishing() || isDestroyed()) return;
        if (plan.close) {
            if (plan.jobId != null) state.sent(plan.jobId, plan.target); else state.queuedOffline();
            finish();
            return;
        }
        state.failed(plan.failure == null ? "other" : plan.failure);
        render();
    }

    @Override public void onBackPressed() {
        if (state != null && state.send() == ShareSheetState.Send.SENDING && (meeting == null || meeting.message == null)) return;
        super.onBackPressed();
    }

    /** The quick-input queue's drafts, for the sender. */
    private static final class DraftStore implements ShareSender.Drafts {
        private final android.content.Context app;
        private final CaptureDraftStore store;

        DraftStore(android.content.Context app, String owner) {
            this.app = app;
            this.store = new CaptureDraftStore(app.getFilesDir(), owner);
        }

        @Override public String create(String destinationId, String label, String text) throws IOException {
            CaptureDraftStore.Draft draft = store.create(destinationId, label, CaptureDraftStore.Kind.TEXT);
            store.writeText(draft.id, new String(TextDraft.body(text), StandardCharsets.UTF_8));
            return draft.id;
        }

        @Override public boolean queue(String draftId) {
            try {
                boolean queued = store.sendForCurrentOwner(draftId);
                if (queued) CaptureFiles.tellPayload(app);
                return queued;
            } catch (IOException | RuntimeException failed) {
                return false;
            }
        }

        @Override public void discard(String draftId) {
            try { store.discard(draftId, true); } catch (IOException | RuntimeException keep) { /* the capture list shows it */ }
        }
    }

    /** What a finished send does outside the sheet: on the application's context, so a closed sheet loses nothing. */
    static final class Finish implements ShareSender.Effects {
        private final android.content.Context app;
        private final ShareAnswers.Preview shown;
        private final String label;

        private final String sharedText;

        Finish(android.content.Context app, ShareAnswers.Preview shown, String label) { this(app, shown, label, null); }

        Finish(android.content.Context app, ShareAnswers.Preview shown, String label, String sharedText) {
            this.app = app;
            this.shown = shown;
            this.label = label;
            this.sharedText = sharedText;
        }

        /** The cover for the hand-off: the preview's thumbnail, else the one derived from the shared link (YouTube's), else none. */
        static String cover(ShareAnswers.Preview shown, String sharedText) {
            if (shown != null && shown.thumbnail != null && !shown.thumbnail.isEmpty()) return shown.thumbnail;
            return sharedText == null ? null : PreviewFallback.of(sharedText).thumbnail;
        }

        @Override public void remember(String owner, String destinationId) {
            if (owner == null) return;
            Thread t = new Thread(() -> {
                try {
                    PayloadPort.named(MemoFiles.PORT).call(new JSONObject().put("op", "share-remember").put("owner", owner)
                            .put("id", destinationId).toString(), 3000);
                } catch (Exception ignored) { /* the sheet still starts on the default */ }
            }, "Dayside-share-remember");
            t.setDaemon(true);
            t.start();
        }

        @Override public void handoff(String jobId, String target) { handoff(jobId, target, null); }

        @Override public void handoff(String jobId, String target, String contentId) {
            Intent intent = ShareHandoff.intent(app, jobId, target, shown == null ? null : shown.title,
                    cover(shown, sharedText), shown == null ? null : handoffChannel(shown.channel, shown.provider), shown == null ? -1 : shown.durationSec,
                    contentId);
            boolean opened = false;
            if (intent != null) {
                try { app.startActivity(intent); opened = true; } catch (RuntimeException noScreen) { opened = false; }
            }
            if (!opened) toast("Sent to " + label);
        }

        @Override public void toast(String words) { dev.daysidestation.dayside.shellkit.Notice.say(app, words); }
    }

    @Override public Object onRetainNonConfigurationInstance() { return meeting; }

    @Override protected void onDestroy() {
        if (meeting != null && !isChangingConfigurations()) meeting.dismiss();
        main.removeCallbacksAndMessages(null);
        if (sendKey != null) ShareSender.unwatch(sendKey, sendWatcher);
        // Not the send: it runs on its own executor and finishes without this sheet.
        worker.shutdownNow();
        super.onDestroy();
    }

    private void say(String message) {
        dev.daysidestation.dayside.shellkit.Notice.say(getApplicationContext(), message);
    }
}
