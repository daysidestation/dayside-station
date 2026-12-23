package dev.daysidestation.dayside.cap.nfctap.shell;

import android.app.Activity;
import android.content.Context;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import dev.daysidestation.dayside.shellkit.AdaptiveSheet;
import dev.daysidestation.dayside.shellkit.Buttons;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.ListItem;
import dev.daysidestation.dayside.shellkit.Space;

/** The same activity sheet and controls used by the phone's capture screens. */
abstract class CardSheet extends Activity {
    DaysideTheme theme;
    LinearLayout page;

    @Override protected void attachBaseContext(Context base) {
        super.attachBaseContext(DaysideTheme.wrap(base));
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        theme = DaysideTheme.of(this);
        page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        int inset = px(Space.XL);
        page.setPadding(inset, inset, inset, px(Space.L));
        ScrollView scroll = new ScrollView(this);
        scroll.addView(page);
        setContentView(scroll);
        AdaptiveSheet.presentActivity(this, theme.surface, false);
    }

    int px(int dp) { return Space.px(this, dp); }

    void heading(String title, String detail) {
        page.removeAllViews();
        TextView name = theme.text(this, title, Type.TITLE, theme.ink, true);
        if (android.os.Build.VERSION.SDK_INT >= 28) name.setAccessibilityHeading(true);
        name.setPadding(0, 0, 0, px(Space.S));
        page.addView(name);
        if (detail != null) {
            TextView note = theme.text(this, detail, Type.BODY, theme.inkMuted, false);
            note.setPadding(0, 0, 0, px(Space.L));
            page.addView(note);
        }
    }

    void row(int icon, String title, String detail, Runnable action) {
        ListItem row = new ListItem(this, theme).leadingIcon(icon).headline(title).supporting(detail, 2).boxed();
        if (action == null) row.passive();
        else row.trailingText("›").onClick(action);
        add(row);
    }

    void add(View view) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
        p.bottomMargin = px(Space.S);
        page.addView(view, p);
    }

    void primary(String title, Runnable action) {
        TextView button = Buttons.filled(this, title);
        button.setOnClickListener(v -> action.run());
        add(button);
    }

    void secondary(String title, Runnable action, boolean danger) {
        TextView button = Buttons.text(this, title);
        if (danger) button.setTextColor(theme.danger);
        button.setOnClickListener(v -> action.run());
        page.addView(button);
    }

    EditText field(String hint) {
        EditText input = theme.style(new EditText(this), Type.BODY, theme.ink, false);
        input.setHint(hint);
        input.setHintTextColor(theme.inkMuted);
        input.setSingleLine();
        input.setMinHeight(px(Buttons.FILLED_DP));
        input.setBackground(theme.round(theme.surfaceVariant, DaysideTheme.Radius.SMALL));
        input.setPadding(px(Space.L), 0, px(Space.L), 0);
        input.setSaveEnabled(false);
        add(input);
        return input;
    }
}
