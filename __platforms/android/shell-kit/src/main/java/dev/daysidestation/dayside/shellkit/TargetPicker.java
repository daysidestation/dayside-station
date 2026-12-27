package dev.daysidestation.dayside.shellkit;

import android.app.Activity;
import android.content.res.ColorStateList;
import android.content.SharedPreferences;
import android.os.Handler;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;

import org.json.JSONObject;

import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;

/**
 * The one device picker (Now playing's view switcher and its WHERE chip, a library page's Play on…), a
 * bottom sheet (design sweep D18): this phone first, then Screens and Speakers (each playing, then idle),
 * each screen with what it is doing, checked as the sheet opens ("Off", blank when idle,
 * the title); off screens fold under one "Unavailable · N" row and cannot be picked, except the
 * one in use, which stays in Available. Every row is a DeviceTile at its 56 dp minimum, so an idle
 * answer moves nothing.
 */
public final class TargetPicker {
    /** What the picker asks of home: what one screen is doing now ({ok, status, snapshot?}, as JSON text). Blocking. */
    public interface Sessions {
        String screenSession(String device, long waitMs) throws Exception;

        /** The screens this phone can be a remote for: {ok, items:[{id, name, ...}]}. Blocking. */
        String screens(long waitMs) throws Exception;
    }

    /**
     * Asks home for the screens list (off the main thread, on {@code io}), saves it as the phone home's cached list,
     * and adds its rows to the open picker. {@code mine}: how many of {@code targets} are the phone's own rows.
     */
    public static void refreshScreens(Activity a, Sessions media, ExecutorService io, Handler main, SharedPreferences home,
                                      String cachedJson, List<Target> targets, int mine, Shown shown) {
        io.execute(() -> {
            String fresh = null, problem = "";
            try {
                JSONObject reply = new JSONObject(media.screens(6000));
                org.json.JSONArray items = reply.optJSONArray("items");
                if (items != null) fresh = items.toString();
            } catch (Exception e) { problem = "Can't reach home: only this phone"; }
            String list = fresh, note = problem;
            main.post(() -> {
                if (a.isFinishing()) return;
                if (list != null && !list.equals(cachedJson)) home.edit().putString("screens", list).apply();
                shown.add(list == null ? new java.util.ArrayList<>() : cachedScreens(list),
                        list == null && targets.size() > mine ? "" : note);
            });
        });
    }

    /** The phone home's cached screens list ({id, name, type, shortName?, preposition?} rows) as picker targets. */
    public static List<Target> cachedScreens(String json) {
        List<Target> out = new java.util.ArrayList<>();
        try {
            org.json.JSONArray items = json == null || json.isEmpty() ? new org.json.JSONArray() : new org.json.JSONArray(json);
            for (int i = 0; i < items.length(); i++) {
                JSONObject o = items.optJSONObject(i);
                if (o == null || o.optString("id").isEmpty()) continue;
                out.add(new Target(o.optString("id"), o.optString("name", o.optString("id")), o.optString("type"),
                        o.optString("shortName", ""), o.optString("preposition", "")));
            }
        } catch (Exception unreadable) { /* none */ }
        return out;
    }

    public static final String LOCAL = "local";

    private TargetPicker() { }

    /**
     * One row: this phone ({@link #LOCAL}) or a screen's device id, its name, registry type, and short
     * name (devices.yml {@code short_name}, what a play chip says; "" for none), and preposition
     * (devices.yml {@code preposition}: "in" or "on", how its place is said; "" for none, said "on").
     */
    public static final class Target {
        public final String id, name, type, shortName, preposition;
        public Target(String id, String name, String type) { this(id, name, type, ""); }
        public Target(String id, String name, String type, String shortName) { this(id, name, type, shortName, ""); }
        public Target(String id, String name, String type, String shortName, String preposition) {
            this.id = id; this.name = name; this.type = type == null ? "" : type;
            this.shortName = shortName == null ? "" : shortName;
            this.preposition = preposition == null ? "" : preposition;
        }
    }

    /** Whether {@code targets} has a row for {@code id}. */
    public static boolean lists(List<Target> targets, String id) {
        if (targets == null || id == null) return false;
        for (Target t : targets) if (id.equals(t.id)) return true;
        return false;
    }

    /** The short name {@code targets} give {@code id} ("" when none does). */
    public static String shortNameOf(List<Target> targets, String id) {
        if (targets == null || id == null) return "";
        for (Target t : targets) if (id.equals(t.id)) return t.shortName;
        return "";
    }

    /** The preposition {@code targets} give {@code id} ("" when none does). */
    public static String prepositionOf(List<Target> targets, String id) {
        if (targets == null || id == null) return "";
        for (Target t : targets) if (id.equals(t.id)) return t.preposition;
        return "";
    }

    /** "in office", "on piano": where {@code targets} say {@code id} is, for a sentence; the name's guess, "on", when not listed. */
    public static String placeOf(List<Target> targets, String id, String name) {
        return PlaceLabel.inSentence(name, shortNameOf(targets, id), prepositionOf(targets, id));
    }

    /**
     * A pick: the id, the name, and the screen's answer as the picker read it
     * (ScreenMemory's encoding; null for this phone or a row picked before any answer).
     */
    public interface Picked { void on(String id, String name, String snapshot); }

    /** The registry's device type as an icon (DeviceTile's one map of kinds). */
    public static int iconFor(String type, String name) {
        return DeviceTile.icon(type, name);
    }

    /**
     * A screen's or speaker's tile from its answer (DeviceTileModel): idle says nothing, off says "Off", playing
     * or paused has the item's thumbnail, title and, with a real position and duration, its bar.
     * {@code receivedAt}: when the phone received the answer (the snapshot has no sample time).
     */
    public static DeviceTileModel tileModel(String name, ScreenSnapshot snap, long receivedAt) {
        switch (snap.reach) {
            case OFF: case NOT_ON: return DeviceTileModel.status(name, "Off");
            case IDLE: return DeviceTileModel.idle(name);
            case PLAYING_OR_PAUSED: {
                ScreenSnapshot.Entry now = snap.currentEntry();
                if (now == null) return DeviceTileModel.idle(name);
                return DeviceTileModel.playing(name, new DeviceTileModel.NowPlaying(now.thumbnail, now.title,
                        snap.positionGiven ? snap.positionMs : -1, now.durationMs, "playing".equals(snap.state), receivedAt, snap.rate).onPage(snap.page));
            }
            default: return DeviceTileModel.status(name, "Can't check");
        }
    }

    /** Whether a row can be picked: anything but an off screen, and always the one in use. */
    public static boolean pickable(ScreenSnapshot snap, boolean current) {
        boolean off = snap.reach == ScreenSnapshot.Reach.OFF || snap.reach == ScreenSnapshot.Reach.NOT_ON;
        return current || !off;
    }

    /** The open picker: more screens can be added while it shows (a list fetched after it opened). */
    public static final class Shown {
        private final Runnable2<List<Target>, String> add;
        public Shown(Runnable2<List<Target>, String> add) { this.add = add; }

        /** Adds rows for targets not shown yet, and sets the note under the list ("" for none). */
        public void add(List<Target> more, String note) { add.run(more, note); }
    }

    public interface Runnable2<A, B> { void run(A a, B b); }

    /**
     * The sheet's sections: This phone, Screens and Speakers (each playing, then idle; a heading shown once it has
     * a row), and the collapsed Off row with its list.
     */
    private static final class Sections {
        LinearLayout local, offList;
        TextView offRow;
        final java.util.EnumMap<PickerGroups.Section, ViewGroup> lists = new java.util.EnumMap<>(PickerGroups.Section.class);
        final java.util.EnumMap<PickerGroups.Section, View> heads = new java.util.EnumMap<>(PickerGroups.Section.class);
        final java.util.EnumMap<PickerGroups.Section, java.util.List<PickerGroups.Group>> groups = new java.util.EnumMap<>(PickerGroups.Section.class);
        /** Each grid's device ids in their drawn order (sheet.frame's order). */
        final java.util.EnumMap<PickerGroups.Section, java.util.List<String>> ids = new java.util.EnumMap<>(PickerGroups.Section.class);
        int off;
        boolean open;
    }

    /** What a picker is for: its heading, and the word TalkBack reads before a row's name ("Play on", "Move to", "Show"). */
    public static final class Purpose {
        public final String heading, verb;
        /** A view over the devices (Move to…'s Whole queue / Just this toggle), or null. */
        public View extra;
        public Purpose(String heading, String verb) { this.heading = heading; this.verb = verb; }

        public Purpose withExtra(View v) { extra = v; return this; }
    }

    /**
     * Shows the picker at once, as a bottom sheet (design sweep D18). {@code targets} is this
     * phone first, then the screens (the last known list is enough: a screen's own check
     * says whether it is there). Every screen is checked at the same time, on the picker's
     * own threads; a row reads "Checking…" in Available until its answer, then moves to its
     * place (animated). A tap on a row still being checked waits for that row (PickRow).
     * {@code current} is checked; {@code note} shows under the list.
     */
    public static Shown show(Activity a, DaysideTheme base, List<Target> targets, String current, String note,
                      Sessions media, Handler main, Picked picked) {
        return show(a, base, "Play on", targets, current, note, media, main, picked);
    }

    /** As above, headed {@code heading} (the Devices tab's Move to… for a phone playing to home). */
    public static Shown show(Activity a, DaysideTheme base, String heading, List<Target> targets, String current, String note,
                      Sessions media, Handler main, Picked picked) {
        return show(a, base, new Purpose(heading, "Play on"), targets, current, note, null, media, main, picked);
    }

    /**
     * As above for a purpose (Now playing's view switcher, "Show what's playing on", and its WHERE chip, "Move
     * to…"), with what plays on this phone ({@code localNow}, null for nothing), drawn as a device tile like the rest.
     */
    public static Shown show(Activity a, DaysideTheme base, Purpose purpose, List<Target> targets, String current, String note,
                      DeviceTileModel.NowPlaying localNow, Sessions media, Handler main, Picked picked) {
        String heading = purpose.heading;
        float density = a.getResources().getDisplayMetrics().density;
        java.util.function.IntUnaryOperator dp = v -> Math.round(v * density);
        BottomSheet sheet = new BottomSheet(a);
        LinearLayout col = new LinearLayout(a);
        col.setOrientation(LinearLayout.VERTICAL);
        TextView title = base.text(a, heading, Type.TITLE, base.ink, true);
        if (android.os.Build.VERSION.SDK_INT >= 28) title.setAccessibilityHeading(true);   // API 28+; minSdk is 26
        title.setPaddingRelative(dp.applyAsInt(20), 0, dp.applyAsInt(20), dp.applyAsInt(8));
        col.addView(title);
        if (purpose.extra != null) col.addView(purpose.extra);
        Sections sec = new Sections();
        TextView localHead = base.text(a, PickerGroups.THIS_PHONE, Type.LABEL, base.inkMuted, true);
        localHead.setPaddingRelative(dp.applyAsInt(20), dp.applyAsInt(4), dp.applyAsInt(20), dp.applyAsInt(4));
        col.addView(localHead);
        sec.local = section(a);
        col.addView(sec.local);
        sec.lists.put(PickerGroups.Section.PHONE, sec.local);
        sec.heads.put(PickerGroups.Section.PHONE, localHead);
        for (PickerGroups.Section s : new PickerGroups.Section[] { PickerGroups.Section.SCREENS, PickerGroups.Section.SPEAKERS }) {
            TextView head = base.text(a, PickerGroups.heading(s), Type.LABEL, base.inkMuted, true);
            head.setPaddingRelative(dp.applyAsInt(20), dp.applyAsInt(12), dp.applyAsInt(20), dp.applyAsInt(4));
            // Shown once the section has a row: a household with no speakers has no Speakers heading.
            head.setVisibility(View.GONE);
            col.addView(head);
            // Screens and Speakers as two columns of tiles (phone 374); This phone stays one full-width row.
            // No layout animation: the order is decided before the sheet draws (PickerOrder), and nothing moves after.
            TileGrid list = new TileGrid(a);
            list.setPaddingRelative(dp.applyAsInt(8), 0, dp.applyAsInt(8), 0);
            final String sectionName = s.name().toLowerCase(java.util.Locale.ROOT);
            final int[] logged = new int[3];
            list.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
                if (java.util.Arrays.equals(logged, list.measured) || list.measured[2] == 0) return;
                System.arraycopy(list.measured, 0, logged, 0, 3);
                try {
                    UiTelemetry.event("PlayOn", "sheet.frame", new JSONObject().put("section", sectionName).put("tileFrames", frames(list))
                            .put("order", android.text.TextUtils.join(",", sec.ids.get(s)))
                            .put("tiles", list.measured[2]).put("tileDp", Math.round(list.measured[0] / density) + "x" + Math.round(list.measured[1] / density))
                            .put("topDp", Math.round(t / density)).put("heightDp", Math.round((b - t) / density)));
                } catch (org.json.JSONException ignored) { }
            });
            col.addView(list);
            sec.lists.put(s, list);
            sec.heads.put(s, head);
            sec.groups.put(s, new java.util.ArrayList<>());
            sec.ids.put(s, new java.util.ArrayList<>());
        }
        sec.offRow = base.text(a, "", Type.LABEL, base.inkMuted, false);
        sec.offRow.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 13);
        sec.offRow.setMinHeight(dp.applyAsInt(48));
        sec.offRow.setGravity(Gravity.CENTER_VERTICAL);
        sec.offRow.setPaddingRelative(dp.applyAsInt(60), 0, dp.applyAsInt(20), 0);
        sec.offRow.setBackground(base.pressable(null));
        sec.offRow.setVisibility(View.GONE);
        sec.offRow.setCompoundDrawablesRelativeWithIntrinsicBounds(0, 0, R.drawable.dayside_ic_expand, 0);
        sec.offRow.setCompoundDrawableTintList(ColorStateList.valueOf(base.inkMuted));
        sec.offRow.setOnClickListener(v -> {
            sec.open = !sec.open;
            sec.offList.setVisibility(sec.open ? View.VISIBLE : View.GONE);
            v.setContentDescription(PickerGroups.offLabel(sec.off) + (sec.open ? ", shown" : ", hidden. Show them"));
            UiTelemetry.event("PlayOn", "play-on.off-toggle", new JSONObject());
        });
        UiTelemetry.tag(sec.offRow, "play-on.off");
        col.addView(sec.offRow);
        sec.offList = section(a);
        sec.offList.setVisibility(View.GONE);   // collapsed by default, every time
        col.addView(sec.offList);
        TextView noteLine = base.text(a, "", Type.LABEL, base.inkMuted, false);
        noteLine.setPaddingRelative(dp.applyAsInt(20), dp.applyAsInt(8), dp.applyAsInt(20), 0);
        col.addView(noteLine);
        android.widget.ScrollView scroll = new android.widget.ScrollView(a) {
            @Override protected void onMeasure(int w, int h) {
                int max = Math.round(a.getResources().getDisplayMetrics().heightPixels * 0.75f);
                super.onMeasure(w, View.MeasureSpec.makeMeasureSpec(max, View.MeasureSpec.AT_MOST));
            }
        };
        scroll.addView(col);
        sheet.body().addView(scroll, new LinearLayout.LayoutParams(-1, -2));
        ExecutorService checks = java.util.concurrent.Executors.newCachedThreadPool(r -> {
            Thread t = new Thread(r, "play-on-check");
            t.setDaemon(true);
            return t;
        });
        java.util.Set<String> shown = new java.util.HashSet<>();
        boolean[] picking = new boolean[1];
        long openedAt = android.os.SystemClock.elapsedRealtime();
        Runnable2<List<Target>, String> add = (more, words) -> {
            if (words != null) setNote(noteLine, words);
            // The order from the last snapshots (ScreenMemory, the fleet's cache), before a row is drawn (PickerOrder).
            java.util.Map<String, ScreenSnapshot> cached = new java.util.HashMap<>();
            for (Target target : more) {
                ScreenMemory.Record r = LOCAL.equals(target.id) ? null : ScreenMemory.recall(a, target.id);
                if (r != null) cached.put(target.id, r.snapshot());
            }
            for (Target target : PickerOrder.sort(more, t -> t.id, t -> PickerOrder.of(cached.get(t.id)), current)) {
                if (!shown.add(target.id)) continue;
                addRow(a, base, dp, sec, purpose, localNow, target, current, cached.get(target.id), media, main, checks, sheet, picked, picking, openedAt);
            }
        };
        add.run(targets, note == null ? "" : note);
        sheet.onDismiss(checks::shutdownNow);
        sheet.show();
        return new Shown(add);
    }

    /** The tiles' frames for sheet.frame: each tile's height and whether it has its line and its bar. */
    private static String frames(ViewGroup list) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < list.getChildCount(); i++) {
            View v = list.getChildAt(i);
            if (b.length() > 0) b.append(' ');
            b.append(v instanceof DeviceTile ? ((DeviceTile) v).frame() : Math.round(v.getHeight() / v.getResources().getDisplayMetrics().density) + "dp");
        }
        return b.toString();
    }

    private static LinearLayout section(Activity a) {
        LinearLayout l = new LinearLayout(a);
        l.setOrientation(LinearLayout.VERTICAL);
        return l;
    }

    private static void setNote(TextView line, String words) {
        line.setText(words);
        line.setVisibility(words.isEmpty() ? View.GONE : View.VISIBLE);
    }

    /**
     * Places a row once, as the sheet is built in PickerOrder's order: in its section's grid, or under Off when its
     * last snapshot says off. Never called again for a row (a fresh answer changes its contents only).
     */
    private static void file(Sections sec, PickerGroups.Section where, View row, PickerGroups.Group g, String id) {
        ViewGroup list = sec.lists.get(where);
        if (g == PickerGroups.Group.OFF) {
            sec.offList.addView(row);
            sec.off++;
            sec.offRow.setText(PickerGroups.offLabel(sec.off));
            sec.offRow.setContentDescription(PickerGroups.offLabel(sec.off) + (sec.open ? ", shown" : ", hidden. Show them"));
            sec.offRow.setVisibility(View.VISIBLE);
            return;
        }
        list.addView(row);
        sec.groups.get(where).add(g);
        sec.ids.get(where).add(id);
        sec.heads.get(where).setVisibility(View.VISIBLE);
    }

    private static void addRow(Activity a, DaysideTheme base, java.util.function.IntUnaryOperator dp, Sections sec,
                               Purpose purpose, DeviceTileModel.NowPlaying localNow, Target target, String current, ScreenSnapshot cached,
                               Sessions media, Handler main, ExecutorService checks,
                               BottomSheet dialog, Picked picked, boolean[] picking, long openedAt) {
        final String id = target.id, label = target.name;
        final boolean on = id.equals(current), local = LOCAL.equals(id);
        final PickRow state = new PickRow(local, on);
        final String[] answer = new String[1];
        // The device tile (DeviceTile, phone 375): the same pattern in every device list. Blank until it answers.
        DeviceTile row = new DeviceTile(a, base, DeviceTile.Size.ROW, local ? DeviceTile.icon("phone", label) : iconFor(target.type, label));
        row.bind(local ? (localNow == null ? DeviceTileModel.idle(label) : DeviceTileModel.playing(label, localNow)) : DeviceTileModel.idle(label));
        row.setCurrent(on);
        // This phone's full-width row keeps the page's 20 dp; a tile in the grid is 12 dp in.
        if (local) row.setPaddingRelative(dp.applyAsInt(20), row.getPaddingTop(), dp.applyAsInt(20), row.getPaddingBottom());
        if (on) {
            ImageView check = new ImageView(a);
            check.setImageResource(R.drawable.dayside_ic_check);
            check.setImageTintList(ColorStateList.valueOf(base.primary));
            row.setEnd(check);
        }
        String spokenAs = on ? label + ", " + ("Show".equals(purpose.verb) ? "shown now" : "playing here") : purpose.verb + " " + label;
        row.setContentDescription(spokenAs);
        UiTelemetry.tag(row, "play-on." + (local ? "local" : id));
        Runnable pick = () -> {
            if (picking[0]) return;
            picking[0] = true;
            dialog.dismiss();
            picked.on(id, label, answer[0]);
        };
        row.setOnClickListener(v -> {
            switch (state.tap()) {
                case PICK: pick.run(); break;
                case WAIT:
                    row.bind(DeviceTileModel.status(label, "Checking… plays here when it answers"));
                    UiTelemetry.event("PlayOn", "play-on.wait", new JSONObject());
                    break;
                default: break;
            }
        });
        if (local) { sec.local.addView(row); return; }
        final PickerGroups.Section where = PickerGroups.section(id, target.type);
        // Its last snapshot's tile and place from the first frame (blank and in its section when there is none).
        if (cached != null) row.bind(tileModel(label, cached, android.os.SystemClock.elapsedRealtime()));
        file(sec, where, row, cached == null ? PickerGroups.Group.IDLE : PickerGroups.of(cached.reach, on), id);
        try {
            checks.execute(() -> {
                JSONObject reply = null;
                ScreenSnapshot snap;
                try {
                    reply = new JSONObject(media.screenSession(id, 4000));
                    snap = ScreenSnapshot.parse(reply);
                } catch (Exception unreachable) { snap = ScreenSnapshot.unreachable(); }
                ScreenMemory.remember(a, id, reply);
                ScreenSnapshot got = snap;
                String encoded = got.failed() || reply == null ? null : ScreenMemory.encode(reply, System.currentTimeMillis());
                main.post(() -> {
                    answer[0] = encoded;
                    row.bind(tileModel(label, got, android.os.SystemClock.elapsedRealtime()));
                    String line = row.model().secondLine();
                    row.setContentDescription(line.isEmpty() ? spokenAs : spokenAs + ", " + line);
                    PickRow.Answer next = state.answer(got);
                    if (next == PickRow.Answer.DISABLE) {
                        row.setAlpha(0.45f);
                        row.setContentDescription(label + ", off");
                    } else if (next == PickRow.Answer.PICK && dialog.showing()) {
                        pick.run();
                        return;
                    }
                    // In place: the tile's bar, title and thumbnail change, never its position (re-sorted next open).
                });
            });
        } catch (java.util.concurrent.RejectedExecutionException closed) { /* the picker is gone */ }
    }
}
