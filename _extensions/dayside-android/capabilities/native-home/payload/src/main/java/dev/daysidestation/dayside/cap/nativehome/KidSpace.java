package dev.daysidestation.dayside.cap.nativehome;

import android.app.Activity;
import android.graphics.Bitmap;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.BaseAdapter;
import android.widget.FrameLayout;
import android.widget.GridView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.UiTelemetry;

/**
 * A child's space on the tablet, over the home while their session (kind "space") runs:
 * their time left at the top, always, and three shelves, Music, Stories and Games.
 *
 * It opens with the parent present ("A parent is here"): the parent sets the time (5 minutes
 * a step) and hands the tablet over. From then the time is the child's to watch, not to
 * change: a tap on it asks for the parent code, and a right code brings the parent back.
 * End and lock is there for both.
 *
 * What a shelf may do is State Gates' answer for this child (Allowance): music and stories
 * play when allowed; games always list, and one plays when the policy grants it, when the
 * parent is present, or after "Ask Mom or Dad" is approved or the parent code is typed here.
 * Main thread only; every network step runs on the space's own worker.
 */
final class KidSpace {
    /** What the space asks of the capability. Every method but name/remaining/parentHere may block. */
    interface Kid {
        /** The child's id and name as shown, or null when no space runs. */
        String id();
        String name();
        long remainingMs();
        /** Before the hand-over, or after a right code here. */
        boolean parentHere();
        /** The step a parent adds or takes away, in minutes (home.kidStepMinutes). */
        int stepMinutes();
        /** Plus or minus minutes, the parent present. Null when done, else why not. */
        String adjust(int minutes);
        void handOver();
        void parentBack();
        void endAndLock();
        /** The content id a shelf browses ("music" or "stories"), or "" when the household set none. */
        String shelf(String which);
        Allowance allowance(String capability);
        /** [{id, title, thumbnail?, container}] under a content id; throws when home does not answer. */
        JSONArray list(String contentId) throws Exception;
        /** A thumbnail at about tile size, or null. */
        Bitmap thumb(String url, int px);
        /** Play an item of a shelf. Null when it started, else why not. */
        String play(String contentId, String title, String capability);
        /** [{gameId, title, art?}] downloaded on this tablet. */
        JSONArray games();
        /** Start a game; how: policy, parent, code or approved. Null when it started, else why not. */
        String playGame(String gameId, String title, String how);
        /** Ask a parent for game time: the request's id. Throws with the answer's code when it cannot. */
        String ask() throws Exception;
        /** A request's state ({status, message?}), or null when home does not answer. */
        JSONObject askStatus(String requestId);
        void event(String name, Object... keyValues);
    }

    static final long ASK_POLL_MS = 4_000;
    static final String MUSIC = "music", STORIES = "stories", GAMES = "games";

    private final Activity a;
    private final DaysideTheme theme;
    private final Kid kid;
    private final ParentMenu pad;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final java.util.concurrent.ExecutorService work = java.util.concurrent.Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "home-kid-space");
        t.setDaemon(true);
        return t;
    });
    private final java.util.concurrent.ExecutorService thumbs = java.util.concurrent.Executors.newFixedThreadPool(2, r -> {
        Thread t = new Thread(r, "home-kid-thumbs");
        t.setDaemon(true);
        return t;
    });

    final FrameLayout root;
    private final TextView title, timer, presence, message, back;
    /** A card in the page for what needs an answer: a game's gate, the code, End and lock's check. */
    private final LinearLayout card;
    /** The shelves: their tabs, the way up, the line under them and the tiles. */
    private final LinearLayout shelves;
    private final View parentRow;
    private final TextView less, more;
    private final TextView[] tabs = new TextView[3];
    private final GridView grid;
    private final Tiles tiles = new Tiles();
    private String shelf = MUSIC;
    /** The containers opened on the shelf, outermost first: [{id, title}]. */
    private final java.util.ArrayDeque<JSONObject> path = new java.util.ArrayDeque<>();
    private String shownFor;
    private String askId;
    private final Runnable clock = new Runnable() {
        @Override public void run() {
            paintTime();
            ui.postDelayed(this, 1000);
        }
    };
    private final Runnable poll = this::pollAsk;

    KidSpace(Activity a, Kid kid, ParentMenu pad) {
        this.a = a;
        this.kid = kid;
        this.pad = pad;
        theme = DaysideTheme.of(a);
        root = new FrameLayout(a);
        root.setBackgroundColor(theme.background);
        root.setClickable(true);
        root.setTag(ParentMenu.OVERLAY_TAG);     // no burn-in drift: it changes all the time
        root.setElevation(Space.px(a, 8));
        LinearLayout col = new LinearLayout(a);
        col.setOrientation(LinearLayout.VERTICAL);
        int pad0 = Space.px(a, Space.XL);
        col.setPadding(pad0, pad0, pad0, pad0);
        root.addView(col, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // The top: whose space, the time left, End and lock.
        LinearLayout top = new LinearLayout(a);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        title = theme.text(a, "", DaysideTheme.Type.HEADLINE, theme.ink, true);
        top.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        timer = theme.text(a, "", DaysideTheme.Type.HEADLINE, theme.ink, true);
        timer.setGravity(Gravity.CENTER);
        int tp = Space.px(a, Space.L);
        timer.setPadding(tp, Space.px(a, Space.S), tp, Space.px(a, Space.S));
        timer.setBackground(theme.pressable(DaysideTheme.round(theme.surfaceVariant, theme.radius(DaysideTheme.Radius.LARGE))));
        UiTelemetry.tag(timer, "home.space.time");
        timer.setOnClickListener(v -> timeTapped());
        top.addView(timer);
        TextView end = pill("End and lock", false, "home.kid.end", v -> confirmEnd());
        LinearLayout.LayoutParams ep = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ep.setMarginStart(Space.px(a, Space.M));
        top.addView(end, ep);
        col.addView(top);

        // The parent's row: present, the time in steps, the hand-over.
        LinearLayout pr = new LinearLayout(a);
        pr.setOrientation(LinearLayout.HORIZONTAL);
        pr.setGravity(Gravity.CENTER_VERTICAL);
        pr.setPadding(Space.px(a, Space.L), Space.px(a, Space.S), Space.px(a, Space.S), Space.px(a, Space.S));
        pr.setBackground(DaysideTheme.round(theme.surfaceVariant, theme.radius(DaysideTheme.Radius.MEDIUM)));
        presence = theme.text(a, "A parent is here. Set the time, then hand over.", DaysideTheme.Type.BODY, theme.ink, false);
        pr.addView(presence, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        less = pill("", false, "home.space.less", v -> adjust(-kid.stepMinutes()));
        more = pill("", false, "home.space.more", v -> adjust(kid.stepMinutes()));
        View hand = pill("Hand over", true, "home.space.hand_over", v -> { kid.handOver(); refresh(); });
        for (View b : new View[] { less, more, hand }) {
            LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            bp.setMarginStart(Space.px(a, Space.S));
            pr.addView(b, bp);
        }
        parentRow = pr;
        LinearLayout.LayoutParams prp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        prp.topMargin = Space.px(a, Space.M);
        col.addView(pr, prp);

        card = new LinearLayout(a);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(DaysideTheme.round(theme.surface, theme.radius(DaysideTheme.Radius.MEDIUM)));
        card.setVisibility(View.GONE);
        LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cp.topMargin = Space.px(a, Space.M);
        col.addView(card, cp);

        // The shelves.
        LinearLayout tabRow = new LinearLayout(a);
        tabRow.setOrientation(LinearLayout.HORIZONTAL);
        tabRow.setPadding(0, Space.px(a, Space.L), 0, 0);
        String[] names = { "Music", "Stories", "Games" };
        String[] keys = { MUSIC, STORIES, GAMES };
        for (int i = 0; i < 3; i++) {
            final String k = keys[i];
            tabs[i] = pill(names[i], false, "home.space.shelf", v -> openShelf(k));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.setMarginEnd(Space.px(a, Space.S));
            tabRow.addView(tabs[i], lp);
        }
        shelves = new LinearLayout(a);
        shelves.setOrientation(LinearLayout.VERTICAL);
        col.addView(shelves, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        shelves.addView(tabRow);
        back = theme.text(a, "", DaysideTheme.Type.LABEL, theme.primary, true);
        back.setMinHeight(Space.px(a, 48));
        back.setGravity(Gravity.CENTER_VERTICAL);
        UiTelemetry.tag(back, "home.space.up");
        back.setOnClickListener(v -> up());
        shelves.addView(back);
        message = theme.text(a, "", DaysideTheme.Type.BODY, theme.inkMuted, false);
        message.setPadding(0, Space.px(a, Space.S), 0, Space.px(a, Space.S));
        shelves.addView(message);
        grid = new GridView(a);
        grid.setColumnWidth(Space.px(a, 168));
        grid.setNumColumns(GridView.AUTO_FIT);
        grid.setStretchMode(GridView.STRETCH_COLUMN_WIDTH);
        grid.setVerticalSpacing(Space.px(a, Space.M));
        grid.setHorizontalSpacing(Space.px(a, Space.M));
        grid.setPadding(0, Space.px(a, Space.M), 0, Space.px(a, Space.M));
        grid.setClipToPadding(false);
        grid.setAdapter(tiles);
        grid.setOnItemClickListener((p, v, i, id) -> tapped(tiles.items.get(i)));
        shelves.addView(grid, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        root.setVisibility(View.GONE);
    }

    private TextView pill(String text, boolean primary, String tag, View.OnClickListener click) {
        TextView b = theme.text(a, text, DaysideTheme.Type.LABEL, primary ? theme.onPrimary : theme.ink, true);
        b.setGravity(Gravity.CENTER);
        int ph = Space.px(a, Space.L);
        b.setPadding(ph, 0, ph, 0);
        b.setMinHeight(Space.px(a, 48));
        b.setBackground(theme.pressable(DaysideTheme.round(primary ? theme.primary : theme.surface, theme.radius(DaysideTheme.Radius.LARGE))));
        UiTelemetry.tag(b, tag);
        b.setOnClickListener(click);
        return b;
    }

    // ── showing ──────────────────────────────────────────────────────────────

    /** Show or hide the space by the session: a new child starts on Music. Main thread. */
    void refresh() {
        String id = kid.id();
        if (id == null) {
            if (root.getVisibility() == View.VISIBLE) UiTelemetry.screenHidden("home", "space", 0);
            root.setVisibility(View.GONE);
            ui.removeCallbacks(clock);
            ui.removeCallbacks(poll);
            shownFor = null;
            askId = null;
            cardHide();
            return;
        }
        title.setText(kid.name() + "'s space");
        boolean here = kid.parentHere();
        parentRow.setVisibility(here ? View.VISIBLE : View.GONE);
        int step = kid.stepMinutes();
        less.setText("−" + step + " min");
        more.setText("+" + step + " min");
        timer.setContentDescription(here ? "Time left" : "Time left. A parent can tap to change it");
        if (!id.equals(shownFor)) {
            shownFor = id;
            root.setVisibility(View.VISIBLE);
            UiTelemetry.screenShown("home", "space");
            openShelf(MUSIC);
        }
        ui.removeCallbacks(clock);
        clock.run();
    }

    private void paintTime() {
        paintShelves();
        long ms = Math.max(0, kid.remainingMs());
        long min = ms / 60_000, sec = (ms / 1000) % 60;
        timer.setText(String.format(java.util.Locale.ROOT, "%d:%02d left", min, sec));
    }

    private void timeTapped() {
        if (kid.parentHere()) return;          // the parent's row is right there
        kid.event("code_asked", "for", "time");
        codeIn(() -> { pad.close(); kid.parentBack(); refresh(); }, null);
    }

    private void adjust(int minutes) {
        later(() -> {
            String failed = kid.adjust(minutes);
            return () -> { if (failed != null) say(failed); paintTime(); };
        });
    }

    private void confirmEnd() {
        cardShow(null, "End " + kid.name() + "'s time and lock the tablet?",
                cardButton("Not yet", false, "home.kid.end_cancelled", v -> cardHide()),
                cardButton("End now", true, "home.kid.end_confirmed", v -> { cardHide(); kid.endAndLock(); }));
    }

    // ── the card ─────────────────────────────────────────────────────────────

    private void cardShow(String head, String text, View... buttons) {
        if (pad.isOpen()) pad.close();
        card.removeAllViews();
        LinearLayout inner = new LinearLayout(a);
        inner.setOrientation(LinearLayout.VERTICAL);
        int p = Space.px(a, Space.L);
        inner.setPadding(p, p, p, p);
        if (head != null) inner.addView(theme.text(a, head, DaysideTheme.Type.TITLE, theme.ink, true));
        TextView body = theme.text(a, text, DaysideTheme.Type.BODY, theme.ink, false);
        body.setPadding(0, head == null ? 0 : Space.px(a, Space.XS), 0, 0);
        inner.addView(body);
        LinearLayout row = new LinearLayout(a);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.END);
        row.setPadding(0, Space.px(a, Space.M), 0, 0);
        for (View b : buttons) {
            LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            bp.setMarginStart(Space.px(a, Space.S));
            row.addView(b, bp);
        }
        if (buttons.length > 0) inner.addView(row);
        card.addView(inner);
        card.setVisibility(View.VISIBLE);
    }

    /** The code in the card: the shelves step aside while it is up, so the pad has the page. */
    private void codeIn(Runnable onOpen, Runnable closed) {
        pad.openPadIn(card, onOpen, closed);
        paintShelves();
    }

    /** The shelves show unless the code is up in the card. Runs with the clock, so it settles every second. */
    private void paintShelves() {
        int want = pad.isOpen() && card.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE;
        if (shelves.getVisibility() != want) shelves.setVisibility(want);
    }

    private void cardHide() {
        if (pad.isOpen()) pad.close();
        card.removeAllViews();
        card.setVisibility(View.GONE);
        paintShelves();
    }

    private TextView cardButton(String text, boolean primary, String tag, View.OnClickListener click) {
        TextView b = pill(text, primary, tag, click);
        if (!primary) b.setBackground(theme.pressable(DaysideTheme.round(theme.surfaceVariant, theme.radius(DaysideTheme.Radius.LARGE))));
        return b;
    }

    // ── shelves ──────────────────────────────────────────────────────────────

    private void openShelf(String which) {
        shelf = which;
        path.clear();
        String[] keys = { MUSIC, STORIES, GAMES };
        for (int i = 0; i < 3; i++) {
            boolean on = keys[i].equals(which);
            tabs[i].setTextColor(on ? theme.onPrimary : theme.ink);
            tabs[i].setBackground(theme.pressable(DaysideTheme.round(on ? theme.primary : theme.surface, theme.radius(DaysideTheme.Radius.LARGE))));
        }
        load();
    }

    private void up() {
        if (path.isEmpty()) return;
        path.removeLast();
        load();
    }

    private String capability() {
        return MUSIC.equals(shelf) ? Allowance.MUSIC : Allowance.STORIES;
    }

    private void load() {
        final String which = shelf;
        final JSONObject at = path.peekLast();
        back.setVisibility(at == null ? View.GONE : View.VISIBLE);
        if (at != null) {
            JSONObject above = path.size() > 1 ? (JSONObject) path.toArray()[path.size() - 2] : null;
            back.setText("‹ " + (above == null ? (MUSIC.equals(which) ? "Music" : "Stories") : above.optString("title")));
        }
        tiles.show(new java.util.ArrayList<>());
        say("Loading…");
        later(() -> {
            java.util.List<JSONObject> items = new java.util.ArrayList<>();
            String note = null;
            if (GAMES.equals(which)) {
                JSONArray g = kid.games();
                for (int i = 0; i < g.length(); i++) {
                    JSONObject o = g.optJSONObject(i);
                    if (o != null) items.add(new JSONObject().put("game", o.optString("gameId")).put("title", o.optString("title", o.optString("gameId")))
                            .put("art", o.optString("art", "")));
                }
                if (items.isEmpty()) note = "No game is downloaded on this tablet.";
            } else {
                String from = at != null ? at.optString("id") : kid.shelf(which);
                Allowance allowed = kid.allowance(capability());
                if (from.isEmpty()) note = "This shelf is not set up on this tablet.";
                else if (!allowed.granted()) note = Allowance.UNKNOWN.equals(allowed.decision)
                        ? "Not set up for " + kid.name() + " yet. Ask Mom or Dad."
                        : (allowed.reason.isEmpty() ? "Not now." : allowed.reason);
                else {
                    try {
                        JSONArray l = kid.list(from);
                        for (int i = 0; i < l.length(); i++) if (l.optJSONObject(i) != null) items.add(l.optJSONObject(i));
                        if (items.isEmpty()) note = "Nothing here yet.";
                    } catch (Exception e) {
                        note = "Home did not answer. Try again in a moment.";
                    }
                }
            }
            final String n = note;
            return () -> {
                if (!which.equals(shelf) || at != path.peekLast()) return;
                tiles.show(items);
                say(n);
            };
        });
    }

    private void tapped(JSONObject item) {
        if (item.has("game")) { game(item.optString("game"), item.optString("title")); return; }
        // The shelf's first level (an artist, a series) opens; under it, a tap plays.
        if (path.isEmpty() && item.optBoolean("container", true)) {
            path.addLast(item);
            load();
            return;
        }
        String cap = capability();
        later(() -> {
            String failed = kid.play(item.optString("id"), item.optString("title"), cap);
            return () -> say(failed == null ? null : "Did not play: " + failed);
        });
    }

    // ── a game: the policy, the parent, an ask or the code ────────────────────

    private void game(String gameId, String name) {
        later(() -> {
            if (kid.parentHere()) {
                String failed = kid.playGame(gameId, name, "parent");
                return () -> say(failed == null ? null : "Did not start: " + failed);
            }
            Allowance allowed = kid.allowance(Allowance.GAMES_PLAY);
            if (allowed.granted()) {
                String failed = kid.playGame(gameId, name, "policy");
                return () -> say(failed == null ? null : "Did not start: " + failed);
            }
            return () -> gateSheet(gameId, name, allowed.reason);
        });
    }

    private void gateSheet(String gameId, String name, String reason) {
        kid.event("game_gated", "game", gameId);
        String text = reason.isEmpty() ? "Ask Mom or Dad to play." : reason;
        cardShow(name, text,
                cardButton("Not now", false, "home.space.not_now", v -> cardHide()),
                cardButton("Parent code", false, "home.space.code", v -> codeIn(() -> {
                    pad.close();
                    later(() -> {
                        String failed = kid.playGame(gameId, name, "code");
                        return () -> say(failed == null ? null : "Did not start: " + failed);
                    });
                }, null)),
                cardButton("Ask Mom or Dad", true, "home.space.ask", v -> ask(gameId, name)));
    }

    private String waitingGame, waitingName;

    private void ask(String gameId, String name) {
        cardShow(name, "Asking…");
        later(() -> {
            try {
                String id = kid.ask();
                return () -> {
                    askId = id;
                    waitingGame = gameId;
                    waitingName = name;
                    cardShow(name, "Asked Mom or Dad. Waiting for an answer…",
                            cardButton("Parent code", false, "home.space.code", v -> codeIn(() -> {
                                pad.close();
                                askId = null;
                                later(() -> {
                                    String failed = kid.playGame(gameId, name, "code");
                                    return () -> say(failed == null ? null : "Did not start: " + failed);
                                });
                            }, null)));
                    ui.postDelayed(poll, ASK_POLL_MS);
                };
            } catch (Exception e) {
                String code = String.valueOf(e.getMessage());
                return () -> cardShow(name, "LIMIT_REACHED".equals(code) ? "No more asks today."
                        : "ALREADY_OPEN".equals(code) ? "Already asked. Waiting for Mom or Dad…"
                        : "Couldn't ask right now. Try the parent code.",
                        cardButton("OK", false, "home.space.ok", v -> cardHide()));
            }
        });
    }

    private void pollAsk() {
        final String id = askId;
        if (id == null || kid.id() == null) return;
        later(() -> {
            JSONObject r = kid.askStatus(id);
            String status = r == null ? "pending" : r.optString("status", "pending");
            if ("granted".equals(status)) {
                String failed = kid.playGame(waitingGame, waitingName, "approved");
                return () -> {
                    askId = null;
                    cardHide();
                    say(failed == null ? null : "Approved, but it did not start: " + failed);
                };
            }
            if ("pending".equals(status)) return () -> { if (id.equals(askId)) ui.postDelayed(poll, ASK_POLL_MS); };
            String m = r.optString("message", "").trim();
            return () -> {
                askId = null;
                cardShow(waitingName, "denied".equals(status) ? (m.isEmpty() ? "Not now." : "Not now: " + m) : "No answer this time. Try again later.",
                        cardButton("OK", false, "home.space.ok", v -> cardHide()));
            };
        });
    }

    // ── plumbing ─────────────────────────────────────────────────────────────

    private void say(String text) {
        message.setText(text == null ? "" : text);
        message.setVisibility(text == null || text.isEmpty() ? View.GONE : View.VISIBLE);
    }

    private void later(java.util.concurrent.Callable<Runnable> job) {
        work.execute(() -> {
            Runnable then;
            try { then = job.call(); } catch (Exception e) { then = () -> say("Something went wrong. Try again."); }
            final Runnable t = then;
            ui.post(() -> { if (t != null) t.run(); });
        });
    }

    void shutdown() {
        ui.removeCallbacks(clock);
        ui.removeCallbacks(poll);
        work.shutdownNow();
        thumbs.shutdownNow();
    }

    /** The shelf's tiles: a picture and a name. */
    private final class Tiles extends BaseAdapter {
        java.util.List<JSONObject> items = new java.util.ArrayList<>();
        private final java.util.Map<String, Bitmap> cache = new java.util.HashMap<>();

        void show(java.util.List<JSONObject> list) { items = list; notifyDataSetChanged(); }

        @Override public int getCount() { return items.size(); }
        @Override public Object getItem(int i) { return items.get(i); }
        @Override public long getItemId(int i) { return i; }

        @Override public View getView(int i, View reuse, ViewGroup parent) {
            LinearLayout tile;
            ImageView pic;
            TextView name;
            int side = Space.px(a, 152);
            if (reuse instanceof LinearLayout) {
                tile = (LinearLayout) reuse;
                pic = (ImageView) tile.getChildAt(0);
                name = (TextView) tile.getChildAt(1);
            } else {
                tile = new LinearLayout(a);
                tile.setOrientation(LinearLayout.VERTICAL);
                tile.setGravity(Gravity.CENTER_HORIZONTAL);
                pic = new ImageView(a);
                pic.setScaleType(ImageView.ScaleType.CENTER_CROP);
                pic.setBackground(DaysideTheme.round(theme.surfaceVariant, theme.radius(DaysideTheme.Radius.MEDIUM)));
                pic.setClipToOutline(true);
                tile.addView(pic, new LinearLayout.LayoutParams(side, side));
                name = theme.text(a, "", DaysideTheme.Type.LABEL, theme.ink, true);
                name.setGravity(Gravity.CENTER);
                name.setMaxLines(2);
                name.setPadding(0, Space.px(a, Space.S), 0, 0);
                tile.addView(name);
                UiTelemetry.tag(tile, "home.space.item");
            }
            JSONObject it = items.get(i);
            name.setText(it.optString("title"));
            String url = it.optString("art", it.optString("thumbnail", ""));
            pic.setTag(url);
            Bitmap b = cache.get(url);
            pic.setImageBitmap(b);
            if (b == null && !url.isEmpty()) {
                thumbs.execute(() -> {
                    Bitmap got = url.startsWith("/") && !url.startsWith("/api/") ? HomeScreen.decode(url, side) : kid.thumb(url, side);
                    if (got == null) return;
                    ui.post(() -> {
                        cache.put(url, got);
                        if (url.equals(pic.getTag())) pic.setImageBitmap(got);
                    });
                });
            }
            return tile;
        }
    }
}
