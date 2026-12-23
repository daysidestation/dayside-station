package dev.daysidestation.dayside.shell;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.os.Bundle;
import android.text.InputType;
import android.view.WindowManager;
import android.widget.EditText;

/** DUMP-protected local operator screen. Credentials never travel through intent extras. */
public final class ProvisionActivity extends Activity {
    private static final boolean PHONE = "none".equals(BuildConfig.CONTROL_BIND);

    private boolean tablet;

    /** A paired credential wins over the one this build carries. */
    static String phoneToken(Context context) {
        return PHONE ? context.getSharedPreferences("phone", MODE_PRIVATE)
                .getString(BuildConfig.PHONE_ORIGIN, BuildConfig.PHONE_CREDENTIAL) : "";
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        tablet = getIntent().getBooleanExtra("tabletEscape", false);
        if (tablet && BuildConfig.TABLET_ORIGIN.isEmpty()) {
            finish();
            return;
        }
        EditText input = new EditText(this);
        input.setSaveEnabled(false);
        input.setImportantForAutofill(EditText.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle(tablet ? "Tablet escape credential" : PHONE ? "Phone credential" : "Station claim")
                .setMessage(tablet ? BuildConfig.TABLET_ORIGIN : PHONE ? BuildConfig.PHONE_ORIGIN : BuildConfig.STATION_ORIGIN)
                .setView(input)
                .setPositiveButton("Pair", (d, which) -> {
                    String value = input.getText().toString().trim();
                    input.setText("");
                    if (value.isEmpty()) finish(); else change(value);
                })
                .setNeutralButton("Forget", (d, which) -> change(""))
                .setNegativeButton("Cancel", (d, which) -> finish())
                .setOnCancelListener(d -> finish()).create();
        dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        dialog.show();
    }

    private void change(String value) {
        StationSession.queue.execute(() -> {
            try {
                if (tablet) {
                    TabletCredential.change(this, value);
                } else if (PHONE) {
                    if (!value.isEmpty() && BuildConfig.PHONE_ORIGIN.isEmpty()) throw new SecurityException();
                    android.content.SharedPreferences.Editor editor = getSharedPreferences("phone", MODE_PRIVATE).edit().clear();
                    if (!value.isEmpty()) {
                        org.json.JSONObject lease = StationSession.phoneBinding(value);
                        editor.putString(BuildConfig.PHONE_ORIGIN, value).putString("partition", lease.getString("partition"))
                                .putLong("bindingRevision", lease.getLong("bindingRevision"))
                                .putLong("until", lease.getLong("until"));
                    }
                    if (!editor.commit()) throw new IllegalStateException();
                    runOnUiThread(() -> {
                        ((DaysideApplication) getApplication()).applyBinding();
                        result("Credential updated");
                    });
                    return;
                } else {
                    StationSession.change(this, value);
                }
                result("Credential updated");
            } catch (Exception ignored) {
                result("Could not confirm credential update");
            }
        });
    }

    private void result(String message) {
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            new android.app.AlertDialog.Builder(this).setMessage(message).setPositiveButton("OK", null)
                    .setOnDismissListener(d -> finish()).show();
        });
    }
}
