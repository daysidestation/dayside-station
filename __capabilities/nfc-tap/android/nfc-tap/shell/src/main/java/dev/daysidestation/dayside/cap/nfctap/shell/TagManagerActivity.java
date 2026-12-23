package dev.daysidestation.dayside.cap.nfctap.shell;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.text.format.DateUtils;
import android.app.ActionBar;
import android.view.Menu;
import android.view.MenuItem;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.shellkit.BottomSheet;
import dev.daysidestation.dayside.shellkit.Buttons;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.EmptyState;
import dev.daysidestation.dayside.shellkit.PictureTile;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.ListItem;
import dev.daysidestation.dayside.shellkit.PayloadReady;
import dev.daysidestation.dayside.shellkit.PlaylistArtwork;
import dev.daysidestation.dayside.shellkit.ShellStart;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.SwipeTabs;
import dev.daysidestation.dayside.shellkit.TileGrid;

import org.json.JSONObject;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import static dev.daysidestation.dayside.cap.nfctap.shell.TagManagerModel.text;

public final class TagManagerActivity extends Activity {
    private final ManagerReader reader = new ManagerReader();
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final ExecutorService artwork = Executors.newFixedThreadPool(2);
    private final LinearLayout[] panes = new LinearLayout[3];
    private DaysideTheme theme;
    private EditText search;
    private BottomSheet sheet;
    private JSONObject list;
    private String readError;
    private boolean loading;
    private int generation;

    @Override protected void attachBaseContext(Context base) {
        super.attachBaseContext(DaysideTheme.wrap(base));
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (getActionBar() != null) getActionBar().setDisplayHomeAsUpEnabled(true);
        theme = DaysideTheme.of(this);
        LinearLayout root = column();
        root.setBackgroundColor(theme.background);
        SwipeTabs tabs = new SwipeTabs(this, theme);
        for (int i = 0; i < panes.length; i++) {
            ScrollView page = new ScrollView(this);
            page.addView(panes[i] = column());
            tabs.add(TagManagerModel.LABELS.get(i), page);
        }
        tabs.select(0, false);
        root.addView(tabs, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(root);
    }

    private static final int MENU_NEW = 1, MENU_SEARCH = 2;

    /** New tags, only when there are some, then the search icon. */
    @Override public boolean onCreateOptionsMenu(Menu menu) {
        if (search != null) return super.onCreateOptionsMenu(menu);
        int fresh = list == null ? 0 : TagManagerModel.rows(list, "unmapped", "").size();
        if (fresh > 0) {
            // Its own view: the bar would write a text item in capitals.
            TextView words = Buttons.text(this, fresh + " new");
            words.setOnClickListener(v -> showUnassigned());
            menu.add(0, MENU_NEW, 0, fresh + " new").setActionView(words).setShowAsAction(MenuItem.SHOW_AS_ACTION_ALWAYS);
        }
        MenuItem find = menu.add(0, MENU_SEARCH, 1, "Search tags").setIcon(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_search);
        find.getIcon().mutate().setTint(theme.ink);
        find.setShowAsAction(MenuItem.SHOW_AS_ACTION_ALWAYS);
        return true;
    }

    @Override public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == MENU_SEARCH) { openSearch(); return true; }
        if (item.getItemId() == android.R.id.home) { if (search != null) closeSearch(); else finish(); return true; }
        return super.onOptionsItemSelected(item);
    }

    @Override public void onBackPressed() {
        if (search != null) closeSearch(); else super.onBackPressed();
    }

    /** The bar becomes the search field, as the library's does. */
    private void openSearch() {
        ActionBar bar = getActionBar();
        if (bar == null || search != null) return;
        search = new EditText(this);
        search.setHint("Search tags");
        search.setSingleLine();
        theme.style(search, Type.BODY, theme.ink, false);
        search.setHintTextColor(theme.inkMuted);
        search.setBackground(null);
        search.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH);
        search.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
            public void onTextChanged(CharSequence s, int start, int before, int count) { }
            public void afterTextChanged(Editable s) { render(); }
        });
        bar.setDisplayShowTitleEnabled(false);
        bar.setDisplayShowCustomEnabled(true);
        bar.setCustomView(search, new ActionBar.LayoutParams(-1, -1));
        invalidateOptionsMenu();
        search.requestFocus();
        InputMethodManager keys = getSystemService(InputMethodManager.class);
        if (keys != null) search.post(() -> { if (search != null) keys.showSoftInput(search, 0); });
    }

    private void closeSearch() {
        InputMethodManager keys = getSystemService(InputMethodManager.class);
        if (keys != null) keys.hideSoftInputFromWindow(search.getWindowToken(), 0);
        search = null;
        getActionBar().setCustomView(null);
        getActionBar().setDisplayShowCustomEnabled(false);
        getActionBar().setDisplayShowTitleEnabled(true);
        invalidateOptionsMenu();
        render();
    }

    @Override public boolean onNavigateUp() { finish(); return true; }

    @Override protected void onResume() {
        super.onResume();
        reader.start(this, uid -> inspect(uid, reader.original));
        refresh();
    }

    @Override protected void onPause() {
        reader.stop();
        ++generation;
        if (sheet != null) sheet.dismiss();
        super.onPause();
    }

    @Override protected void onStop() { reader.leave(); super.onStop(); }

    @Override protected void onDestroy() {
        worker.shutdownNow();
        artwork.shutdownNow();
        super.onDestroy();
    }

    private void inspect(String uid, Intent original) {
        if (sheet != null) sheet.dismiss();
        startActivity(new Intent(this, AdminActivity.class).putExtra(AdminActivity.EXTRA_UID, uid)
                .putExtra(AdminActivity.EXTRA_TAG_INTENT, original));
    }

    static JSONObject read(String uid) {
        try {
            if (PayloadReady.await(TapActivity.PORT).ready()) {
                JSONObject answer = new JSONObject(PayloadPort.named(TapActivity.PORT)
                        .call(TagManagerModel.read(uid).toString(), 12000));
                return answer;
            }
        } catch (Throwable unavailable) { /* Replaceable payload. Never retry via tap. */ }
        return null;
    }

    private void refresh() {
        int token = ++generation;
        // Coming back keeps the tags on screen while they are read again.
        loading = true;
        if (list == null) render();
        ShellStart.ensure(this);
        worker.execute(() -> {
            JSONObject result = read(null);
            runOnUiThread(() -> {
                if (generation != token || isFinishing() || isDestroyed()) return;
                loading = false;
                readError = TagManagerModel.readError(result);
                if (result != null && result.optBoolean("ok") && "listed".equals(result.optString("status"))
                        && result.optJSONArray("tags") != null) list = result;
                invalidateOptionsMenu();
                render();
            });
        });
    }

    private LinearLayout column() {
        LinearLayout view = new LinearLayout(this);
        view.setOrientation(LinearLayout.VERTICAL);
        return view;
    }

    private static final int COVER_PX = 192;

    private int px(int dp) { return Space.px(this, dp); }

    /** Words on the page's margin, where the rows' own words start. */
    private TextView words(String words, Type type, int color, boolean bold) {
        TextView view = theme.text(this, words, type, color, bold);
        view.setPadding(px(Space.L), px(Space.S), px(Space.L), px(Space.S));
        return view;
    }

    private void render() {
        for (int i = 0; i < panes.length; i++) fill(panes[i], TagManagerModel.KINDS[i]);
    }

    private void showUnassigned() {
        sheet = new BottomSheet(this);
        sheet.body().addView(words("New tags", Type.TITLE, theme.ink, true));
        ScrollView scroll = new ScrollView(this);
        LinearLayout rows = column();
        fill(rows, "unmapped");
        scroll.addView(rows);
        sheet.body().addView(scroll);
        sheet.show();
    }

    private void fill(LinearLayout pane, String kind) {
        pane.removeAllViews();
        if (list == null) {
            pane.addView(loading ? new EmptyState(this, theme, dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_nfc, "Loading tags…", null, null)
                    : new EmptyState(this, theme, dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_nfc, readError, "Try again", this::refresh));
            return;
        }
        String query = search == null || "unmapped".equals(kind) ? "" : search.getText().toString();
        // Media and people have pictures: two columns of covers. Actions and new tags have none: rows.
        TileGrid grid = "content".equals(kind) || "person".equals(kind) ? new TileGrid(this) : null;
        if (grid != null) grid.setPadding(px(Space.M), px(Space.M), px(Space.M), px(Space.XL));
        for (JSONObject tag : TagManagerModel.rows(list, kind, query)) {
            String uid = text(tag, "uid");
            String title = text(tag, "title");
            // The last characters stand in for a name; stickers from one roll often share them, so a named tag goes without.
            String subtitle = "content".equals(kind) ? text(tag, "credit") : "action".equals(kind) ? text(tag, "subtitle") : "";
            String readerName = text(tag, "lastReader");
            long at = tag.optLong("lastUsedAtMs", 0);
            CharSequence when = at <= 0 ? "Never used" : DateUtils.getRelativeTimeSpanString(at, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS, DateUtils.FORMAT_ABBREV_RELATIVE);
            boolean nameless = title.isEmpty() || "Unassigned".equals(title);
            String place = readerName.isEmpty() || at <= 0 ? "" : NfcWords.place(readerName);
            // A tile is half the page wide: one fact to a line, and a book's author says more than the room it was tapped in.
            String more = "content".equals(kind) ? (subtitle.isEmpty() ? "" : subtitle + "\n") + when
                    : "person".equals(kind) ? (place.isEmpty() ? "" : place + "\n") + when
                    : (subtitle.isEmpty() ? "" : subtitle + "\n") + (place.isEmpty() ? "" : place + " · ") + when
                            + (nameless ? " · Tag …" + uid.substring(Math.max(0, uid.length() - 4)) : "");
            String name = nameless ? ("unmapped".equals(kind) ? "New tag" : "Assigned tag") : title;
            if (grid == null) {
                ListItem item = new ListItem(this, theme).leadingIcon("unmapped".equals(kind)
                        ? dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_nfc
                        : dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_open).headline(name);
                item.supporting(more, 3);
                item.onClick(() -> inspect(uid, null));
                pane.addView(item, new LinearLayout.LayoutParams(-1, -2));
                continue;
            }
            PictureTile tile = new PictureTile(this, theme, "person".equals(kind)
                    ? dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_person
                    : dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play, "person".equals(kind), name, more);
            String url = text(tag, "thumb");
            android.graphics.Bitmap ready = url.isEmpty() ? null : PlaylistArtwork.cached(url, COVER_PX);
            if (ready != null) tile.picture(ready);
            else if (!url.isEmpty()) artwork.execute(() -> {
                android.graphics.Bitmap image = PlaylistArtwork.load(url, COVER_PX);
                if (image != null) runOnUiThread(() -> tile.picture(image));
            });
            tile.setOnClickListener(v -> inspect(uid, null));
            grid.addView(tile);
        }
        if (grid != null && grid.getChildCount() > 0) pane.addView(grid, new LinearLayout.LayoutParams(-1, -2));
        if (pane.getChildCount() == 0) pane.addView(new EmptyState(this, theme, dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_nfc,
                query.trim().isEmpty() ? "No tags here yet" : "No matching tags", null, null));
    }
}
