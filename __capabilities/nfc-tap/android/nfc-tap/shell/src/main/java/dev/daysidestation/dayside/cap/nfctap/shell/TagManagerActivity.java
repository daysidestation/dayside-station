package dev.daysidestation.dayside.cap.nfctap.shell;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.text.format.DateUtils;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.shellkit.BottomSheet;
import dev.daysidestation.dayside.shellkit.Buttons;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.ListItem;
import dev.daysidestation.dayside.shellkit.PayloadReady;
import dev.daysidestation.dayside.shellkit.PlaylistArtwork;
import dev.daysidestation.dayside.shellkit.ShellStart;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.SwipeTabs;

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
    private TextView unassigned;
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
        LinearLayout header = new LinearLayout(this);
        search = new EditText(this);
        search.setHint("Search tags");
        search.setSingleLine();
        theme.style(search, Type.BODY, theme.ink, false);
        search.setHintTextColor(theme.inkMuted);
        header.addView(search, new LinearLayout.LayoutParams(0, -2, 1));
        unassigned = Buttons.text(this, "Unassigned");
        unassigned.setOnClickListener(v -> showUnassigned());
        header.addView(unassigned);
        root.addView(header);
        root.addView(theme.text(this, "Scan a tag to inspect it", Type.BODY, theme.inkMuted, false));
        SwipeTabs tabs = new SwipeTabs(this, theme);
        for (int i = 0; i < panes.length; i++) {
            ScrollView page = new ScrollView(this);
            page.addView(panes[i] = column());
            tabs.add(TagManagerModel.LABELS.get(i), page);
        }
        tabs.select(0, false);
        root.addView(tabs, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(root);
        search.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
            public void onTextChanged(CharSequence s, int start, int before, int count) { }
            public void afterTextChanged(Editable s) { render(); }
        });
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
        list = null;
        loading = true;
        render();
        ShellStart.ensure(this);
        worker.execute(() -> {
            JSONObject result = read(null);
            runOnUiThread(() -> {
                if (generation != token || isFinishing() || isDestroyed()) return;
                loading = false;
                readError = TagManagerModel.readError(result);
                if (result != null && result.optBoolean("ok") && "listed".equals(result.optString("status"))
                        && result.optJSONArray("tags") != null) list = result;
                render();
            });
        });
    }

    private LinearLayout column() {
        LinearLayout view = new LinearLayout(this);
        view.setOrientation(LinearLayout.VERTICAL);
        int pad = Space.px(this, Space.S);
        view.setPadding(pad, pad, pad, pad);
        return view;
    }

    private void render() {
        Buttons.enable(unassigned, list != null);
        for (int i = 0; i < panes.length; i++) fill(panes[i], TagManagerModel.KINDS[i]);
    }

    private void showUnassigned() {
        sheet = new BottomSheet(this);
        sheet.body().addView(theme.text(this, "Unassigned", Type.TITLE, theme.ink, true));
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
            pane.addView(theme.text(this, loading ? "Loading tags…" : readError, Type.BODY, theme.inkMuted, false));
            if (!loading) {
                TextView retry = Buttons.text(this, "Retry");
                retry.setOnClickListener(v -> refresh());
                pane.addView(retry);
            }
            return;
        }
        String query = search.getText().toString();
        for (JSONObject tag : TagManagerModel.rows(list, kind, query)) {
            String uid = text(tag, "uid");
            String title = text(tag, "title");
            String subtitle = text(tag, "subtitle");
            String readerName = text(tag, "lastReader");
            long at = tag.optLong("lastUsedAtMs", 0);
            CharSequence when = at <= 0 ? "Never used" : DateUtils.getRelativeTimeSpanString(at);
            String more = (subtitle.isEmpty() ? "" : subtitle + "\n") + "…" + uid.substring(Math.max(0, uid.length() - 4))
                    + (readerName.isEmpty() ? "" : " · " + readerName) + " · " + when;
            ListItem item = new ListItem(this, theme).headline(title.isEmpty() ? ("unmapped".equals(kind) ? "Unassigned" : "Assigned tag") : title);
            item.supporting(more, 3);
            ImageView icon = new ImageView(this);
            icon.setImageResource("person".equals(kind)
                    ? dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_person
                    : dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_nfc);
            item.leading(icon, 48);
            String url = text(tag, "thumb");
            if (!url.isEmpty()) artwork.execute(() -> {
                android.graphics.Bitmap image = PlaylistArtwork.load(url, 144);
                if (image != null) runOnUiThread(() -> icon.setImageBitmap(image));
            });
            item.onClick(() -> inspect(uid, null));
            pane.addView(item, new LinearLayout.LayoutParams(-1, -2));
        }
        if (pane.getChildCount() == 0) pane.addView(theme.text(this,
                query.trim().isEmpty() ? "No tags yet." : "No matching tags.",
                Type.BODY, theme.inkMuted, false));
    }
}
