package dev.daysidestation.dayside.cap.pushreceiver.shell;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.text.Editable;
import android.text.InputFilter;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.NumberPicker;
import android.widget.ScrollView;
import android.widget.TextView;

import dev.daysidestation.dayside.shellkit.Buttons;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.MaxWidthFrame;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.WindowClass;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The terms sheet of an approval push, native because the decision is signed in the app
 * and the kinds of terms are a closed list. It only draws what the payload's sheet
 * (ApprovalPrompt.sheet) offers: the presets as buttons, a minutes picker, "until" choices,
 * a scope row, and (in deny mode) the message field. A choice goes to the payload with the
 * press through ApprovalActivity's send; the payload checks it again before signing.
 *
 *   sheet {"requestId","presets":[{"actionId","label"}],"minutes":{"min","max","value"}|null,
 *          "until":[{"value","label"}],"scope":{"label"}|null,"denyMessage","maxMessage"}
 *
 * Not exported: only ApprovalActivity starts it.
 */
public final class TermsActivity extends Activity {
    public static final String EXTRA_MODE = "dev.daysidestation.dayside.push.approval.mode";
    public static final String MODE_TERMS = "terms";
    public static final String MODE_DENY = "deny";

    private JSONObject press;
    private boolean sending;

    public static Intent intent(Context context, String pressJson, String sheetJson, String mode) {
        return new Intent(context, TermsActivity.class)
                .putExtra(ApprovalActivity.EXTRA_PRESS, pressJson)
                .putExtra(ApprovalActivity.EXTRA_SHEET, sheetJson)
                .putExtra(EXTRA_MODE, mode)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    @Override protected void attachBaseContext(Context base) {
        super.attachBaseContext(DaysideTheme.wrap(base));
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        }
        JSONObject sheet;
        try {
            press = new JSONObject(String.valueOf(getIntent().getStringExtra(ApprovalActivity.EXTRA_PRESS)));
            sheet = new JSONObject(String.valueOf(getIntent().getStringExtra(ApprovalActivity.EXTRA_SHEET)));
        } catch (JSONException unreadable) {
            finish();
            return;
        }
        String prefix = "APPROVAL_" + sheet.optString("requestId", "") + "_";
        boolean deny = MODE_DENY.equals(getIntent().getStringExtra(EXTRA_MODE));

        DaysideTheme t = DaysideTheme.of(this);
        getWindow().setStatusBarColor(t.background);
        getWindow().setNavigationBarColor(t.background);
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        int pad = Space.px(this, Space.XL);
        column.setPadding(pad, Space.px(this, Space.XXL), pad, pad);
        TextView title = t.text(this, deny ? "Deny" : "Approve with terms", Type.DISPLAY, t.ink, true);
        if (Build.VERSION.SDK_INT >= 28) title.setAccessibilityHeading(true);
        column.addView(title);
        if (deny) drawDeny(t, column, sheet, prefix); else drawTerms(t, column, sheet, prefix);
        TextView cancel = Buttons.quiet(this, "Cancel");
        cancel.setOnClickListener(v -> finish());
        add(column, cancel, Space.XL);

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(t.background);
        scroll.setFillViewport(true);
        scroll.addView(MaxWidthFrame.centred(this, column, WindowClass.READABLE_MAX_DP));
        setContentView(scroll);
    }

    private void drawTerms(DaysideTheme t, LinearLayout column, JSONObject sheet, String prefix) {
        JSONArray presets = sheet.optJSONArray("presets");
        for (int i = 0; presets != null && i < presets.length(); i++) {
            JSONObject p = presets.optJSONObject(i);
            if (p == null) continue;
            String actionId = p.optString("actionId");
            if (!actionId.startsWith(prefix)) continue;
            TextView b = Buttons.filled(this, p.optString("label"));
            b.setOnClickListener(v -> submit(actionId, null, null));
            add(column, b, Space.L);
        }
        JSONObject minutes = sheet.optJSONObject("minutes");
        JSONArray until = sheet.optJSONArray("until");
        JSONObject scope = sheet.optJSONObject("scope");
        CheckBox scopeBox = null;
        if (scope != null) {
            scopeBox = new CheckBox(this);
            scopeBox.setText("Only " + scope.optString("label"));
            scopeBox.setTextColor(t.ink);
            add(column, scopeBox, Space.L);
        }
        CheckBox scoped = scopeBox;
        if (minutes != null) {
            add(column, t.text(this, "Minutes", Type.LABEL, t.inkMuted, false), Space.XL);
            NumberPicker picker = new NumberPicker(this);
            int min = Math.max(1, minutes.optInt("min", 1));
            int max = Math.max(min, minutes.optInt("max", min));
            picker.setMinValue(min);
            picker.setMaxValue(max);
            picker.setValue(Math.max(min, Math.min(max, minutes.optInt("value", min))));
            picker.setWrapSelectorWheel(false);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, -2);
            lp.gravity = Gravity.CENTER_HORIZONTAL;
            column.addView(picker, lp);
            TextView approve = Buttons.filled(this, "Approve");
            approve.setOnClickListener(v -> submit(prefix + "TERMS", choice("minutes", picker.getValue(), scoped), null));
            add(column, approve, Space.L);
        }
        for (int i = 0; until != null && i < until.length(); i++) {
            JSONObject u = until.optJSONObject(i);
            if (u == null) continue;
            String value = u.optString("value");
            TextView b = Buttons.text(this, "Approve until " + u.optString("label", value).toLowerCase(java.util.Locale.ROOT));
            b.setOnClickListener(v -> submit(prefix + "TERMS", choice("until", value, scoped), null));
            add(column, b, Space.L);
        }
    }

    private static JSONObject choice(String key, Object value, CheckBox scope) {
        try {
            JSONObject c = new JSONObject().put(key, value);
            if (scope != null && scope.isChecked()) c.put("scope", true);
            return c;
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private void drawDeny(DaysideTheme t, LinearLayout column, JSONObject sheet, String prefix) {
        boolean required = "required".equals(sheet.optString("denyMessage"));
        int max = Math.max(1, sheet.optInt("maxMessage", 200));
        add(column, t.text(this, required ? "Say why (needed)" : "Message (optional)", Type.LABEL, t.inkMuted, false), Space.XL);
        EditText message = new EditText(this);
        message.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        message.setFilters(new InputFilter[] { new InputFilter.LengthFilter(max) });
        message.setTextColor(t.ink);
        add(column, message, Space.S);
        TextView send = Buttons.filled(this, "Deny");
        send.setOnClickListener(v -> submit(prefix + "DENY", null, message.getText().toString()));
        Buttons.enable(send, !required);
        if (required) {
            message.addTextChangedListener(new TextWatcher() {
                @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
                @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
                @Override public void afterTextChanged(Editable s) { Buttons.enable(send, s.toString().trim().length() > 0); }
            });
        }
        add(column, send, Space.L);
    }

    private void submit(String actionId, JSONObject choice, String reply) {
        if (sending) return;
        sending = true;
        JSONObject p;
        try {
            p = new JSONObject(press.toString()).put("actionId", actionId);
            if (choice != null) p.put("choice", choice);
            if (reply != null) p.put("reply", reply);
        } catch (JSONException impossible) {
            sending = false;
            return;
        }
        ApprovalActivity.afterUnlock(this, p, () -> ApprovalActivity.send(this, p.toString(), this::finish));
    }

    private void add(LinearLayout column, View v, int topDp) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.topMargin = Space.px(this, topDp);
        column.addView(v, lp);
    }
}
