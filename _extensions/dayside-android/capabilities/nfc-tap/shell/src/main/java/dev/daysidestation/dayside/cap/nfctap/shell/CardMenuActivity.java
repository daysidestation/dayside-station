package dev.daysidestation.dayside.cap.nfctap.shell;

import dev.daysidestation.dayside.shellkit.R;
import android.app.KeyguardManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.tech.IsoDep;
import android.nfc.tech.NfcA;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.text.InputFilter;
import android.widget.EditText;
import android.widget.Toast;

import java.io.File;
import java.nio.file.Files;
import java.text.DateFormat;
import java.util.Date;
import org.json.JSONObject;

/** Local shortcut only. No NFC transceive, OTP secret, gate action or sticker UID upload. */
public final class CardMenuActivity extends CardSheet {
    private static final String PREFS = "dayside.otp.shortcuts";
    static final String LEARN = "dayside.card.link";
    private SharedPreferences prefs;
    private String key;
    private CancellationSignal prompt;
    private long previous;

    static boolean enabled(Context context) {
        return context.getPackageManager().getComponentEnabledSetting(
                new ComponentName(context, CardMenuActivity.class.getPackage().getName() + ".CardTap")) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED;
    }

    static void listen(Context context, boolean on) {
        context.getPackageManager().setComponentEnabledSetting(new ComponentName(context, CardMenuActivity.class.getPackage().getName() + ".CardTap"),
                on ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED : PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                PackageManager.DONT_KILL_APP);
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (state != null || !accept(getIntent())) finish();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (prompt == null && !accept(intent)) finish();
    }

    private boolean locked() {
        KeyguardManager manager = getSystemService(KeyguardManager.class);
        return manager == null || manager.isKeyguardLocked();
    }

    @SuppressWarnings("deprecation")
    private boolean accept(Intent intent) {
        if (!NfcAdapter.ACTION_TECH_DISCOVERED.equals(intent.getAction()) || locked()) return false;
        Tag tag = intent.getParcelableExtra(NfcAdapter.EXTRA_TAG);
        if (tag == null || NfcA.get(tag) == null || IsoDep.get(tag) == null) return false;
        String id = CardScan.key(tag.getId());
        long now = System.currentTimeMillis();

        boolean linked = id != null && prefs.contains(id);
        if (!CardScan.show(linked, intent.getBooleanExtra(LEARN, false), locked())) return false;
        if (key != null && key.equals(id)) return true;
        key = id;
        Vibrator motor = getSystemService(Vibrator.class);
        if (motor != null && motor.hasVibrator()) motor.vibrate(VibrationEffect.createOneShot(85, VibrationEffect.DEFAULT_AMPLITUDE));
        if (id == null) {
            heading("Card detected", "This card has no stable NFC identifier. A shortcut needs the same identifier on every scan.");
            secondary("Close", this::finish, false);
            return true;
        }
        previous = prefs.getLong(key + ".seen", 0);
        if (linked) prefs.edit().putLong(key + ".seen", now).apply();
        menu();
        return true;
    }

    // Optional non-secret reference supplied by a trusted local enrollment tool.
    // This is a label for an already verified credential, never authorization.
    private String reference() {
        try {
            File file = new File(getNoBackupFilesDir(), "otp-reference.json");
            if (file.length() > 1024) return null;
            JSONObject ref = new JSONObject(new String(Files.readAllBytes(file.toPath()), java.nio.charset.StandardCharsets.UTF_8));
            String user = ref.getString("user");
            String id = ref.getString("id");
            if (!user.matches("[a-zA-Z0-9_.-]{1,128}") || !java.util.UUID.fromString(id).toString().equals(id)) return null;
            return user + " · " + id;
        } catch (Exception absent) { return null; }
    }

    private void credential(String ref) {
        if (ref == null) return;
        int separator = ref.indexOf(" · ");
        if (separator <= 0) return;
        String id = ref.substring(separator + 3);
        row(R.drawable.dayside_ic_key, "Linked credential",
                "OTP credential · " + id.substring(0, Math.min(8, id.length())), null);
    }

    private void menu() {
        String name = prefs.getString(key, null);
        String ref = prefs.getString(key + ".ref", null);
        if (name == null) {
            String candidate = reference();
            heading("Card detected", candidate == null
                    ? "Give this card a name so this phone can recognize it next time."
                    : "Is this the card you set up for this account? Save a shortcut to recognize it next time.");
            credential(candidate);
            primary(candidate == null ? "Name card" : "Link this card", () -> edit("OTP card", candidate));
        } else {
            heading(name, previous == 0 ? "Saved on this phone" :
                    "Previous scan · " + DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(new Date(previous)));
            credential(ref);
            primary("Manage assignments", () -> {
                Intent change = new Intent(this, AssignmentActivity.class);
                if (ref != null && ref.contains(" · ")) change.putExtra("card", ref.substring(ref.indexOf(" · ") + 3));
                startActivity(change);
            });
            secondary("Rename card", () -> edit(name, ref), false);
            secondary("Remove shortcut", () -> {
                heading("Remove shortcut?", "This phone will forget the card. Its six-digit codes will still work.");
                credential(ref);
                secondary("Remove from this phone", () -> confirm("Remove card shortcut", () -> {
                    prefs.edit().remove(key).remove(key + ".ref").remove(key + ".seen").apply();
                    finish();
                }), true);
                secondary("Cancel", this::menu, false);
            }, true);
        }
        secondary("Close", this::finish, false);
    }

    private void edit(String name, String ref) {
        heading("Card name", "Only this phone uses the name. Your access stays the same.");
        EditText field = field("Card name");
        field.setFilters(new InputFilter[]{new InputFilter.LengthFilter(48)});
        field.setText(name);
        field.selectAll();
        field.requestFocus();
        primary("Save", () -> {
            String label = field.getText().toString().trim();
            if (label.isEmpty()) { field.setError("Enter a card name"); return; }
            confirm("Save card shortcut", () -> {
                prefs.edit().putString(key, label).putString(key + ".ref", ref)
                        .putLong(key + ".seen", System.currentTimeMillis()).apply();
                menu();
            });
        });
        secondary("Cancel", this::menu, false);
    }

    private void confirm(String title, Runnable action) {
        if (android.os.Build.VERSION.SDK_INT < 30 || locked()) { finish(); return; }
        CancellationSignal signal = new CancellationSignal();
        prompt = signal;
        new BiometricPrompt.Builder(this).setTitle(title)
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                .setNegativeButton("Cancel", getMainExecutor(), (d,w) -> finish())
                .build().authenticate(signal, getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                        if (prompt != signal || signal.isCanceled() || isFinishing() || locked()) return;
                        prompt = null;
                        action.run();
                    }
                    @Override public void onAuthenticationError(int code, CharSequence reason) {
                        if (prompt != signal || isFinishing()) return;
                        Toast.makeText(CardMenuActivity.this, reason, Toast.LENGTH_SHORT).show();
                        finish();
                    }
                });
    }

    @Override protected void onDestroy() {
        if (prompt != null) prompt.cancel();
        super.onDestroy();
    }
}
