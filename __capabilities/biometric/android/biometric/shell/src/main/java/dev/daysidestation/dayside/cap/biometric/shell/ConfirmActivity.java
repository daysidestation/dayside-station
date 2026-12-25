package dev.daysidestation.dayside.cap.biometric.shell;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.view.WindowManager;

import dev.daysidestation.dayside.api.PayloadPort;

import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.Signature;
import java.util.Base64;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The biometric prompt for one IdentityConfirmation request: translucent, over the lock
 * screen, nothing of its own on screen but the platform's BiometricPrompt (Class 3,
 * and the screen lock where the payload says `screenLock`; no vendor SDK). It asks the payload (port `identity`) what to confirm, signs the
 * statement inside the prompt's CryptoObject with the biometric key when there is one,
 * reports the outcome through the same port and closes. Leaving it unanswered reports a
 * cancel.
 *
 * Not exported: only this app's payload starts it. The port carries JSON, so a payload
 * swap cannot break this installed half.
 */
public final class ConfirmActivity extends Activity {
    public static final String EXTRA_ID = "dev.daysidestation.dayside.identity.id";
    static final String PORT = "identity";
    /** BiometricPrompt.BIOMETRIC_ERROR_HW_NOT_PRESENT, for an Android without the prompt we need. */
    private static final int ERROR_HW_NOT_PRESENT = 12;
    private static final int ERROR_USER_CANCELED = 10;

    private final AtomicBoolean reported = new AtomicBoolean(false);
    private CancellationSignal cancel;
    private String id;

    public static Intent intent(Context context, String id) {
        return new Intent(context, ConfirmActivity.class)
                .putExtra(EXTRA_ID, id)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION);
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        }
        id = getIntent().getStringExtra(EXTRA_ID);
        if (id == null) {
            finish();
            return;
        }
        new Thread(this::begin, "Dayside-confirm").start();
    }

    /** Off the main thread: a port call may wait. */
    private void begin() {
        JSONObject ask;
        try {
            ask = new JSONObject(PayloadPort.named(PORT).call(new JSONObject().put("op", "begin").put("id", id).toString(), 5_000L));
        } catch (Exception notReady) {
            runOnUiThread(this::finish);
            return;
        }
        if (!ask.optBoolean("ok", false)) {
            runOnUiThread(this::finish);
            return;
        }
        runOnUiThread(() -> prompt(ask));
    }

    @android.annotation.TargetApi(30)
    private void prompt(JSONObject ask) {
        if (isFinishing()) return;
        if (Build.VERSION.SDK_INT < 30) {
            report(error(ERROR_HW_NOT_PRESENT));
            return;
        }
        String alias = ask.optString("alias", "");
        String statement = ask.isNull("statement") ? null : ask.optString("statement", null);
        Signature signature = null;
        if (!alias.isEmpty()) {
            try {
                signature = KeystoreKeys.initSign(alias);
            } catch (KeyPermanentlyInvalidatedException ended) {
                report(outcome("invalidated"));
                return;
            } catch (Exception broken) {
                report(error(-1));
                return;
            }
        }
        boolean screenLock = ask.optBoolean("screenLock", false);
        BiometricPrompt.Builder builder = new BiometricPrompt.Builder(this)
                .setTitle(ask.optString("title", "Confirm it's you"))
                .setSubtitle(ask.optString("subtitle", ""))
                .setAllowedAuthenticators((ask.optBoolean("finger", true) ? BiometricManager.Authenticators.BIOMETRIC_STRONG : 0)
                        | (screenLock ? BiometricManager.Authenticators.DEVICE_CREDENTIAL : 0));
        // Android draws its own way out where the screen lock is allowed, and refuses a second one.
        if (!screenLock) builder.setNegativeButton("Cancel", getMainExecutor(), (dialog, which) -> report(error(13)));
        BiometricPrompt prompt = builder.build();
        cancel = new CancellationSignal();
        BiometricPrompt.AuthenticationCallback callback = new BiometricPrompt.AuthenticationCallback() {
            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                JSONObject out = outcome("succeeded");
                if (statement != null && result.getCryptoObject() != null) {
                    try {
                        Signature s = result.getCryptoObject().getSignature();
                        s.update(statement.getBytes(StandardCharsets.UTF_8));
                        out.put("signature", Base64.getUrlEncoder().withoutPadding().encodeToString(s.sign()));
                    } catch (Exception notSigned) {
                        report(error(-1));
                        return;
                    }
                }
                report(out);
            }

            @Override public void onAuthenticationError(int code, CharSequence message) {
                report(error(code));
            }
        };
        if (signature != null) {
            prompt.authenticate(new BiometricPrompt.CryptoObject(signature), cancel, getMainExecutor(), callback);
        } else {
            prompt.authenticate(cancel, getMainExecutor(), callback);
        }
    }

    @Override protected void onDestroy() {
        if (cancel != null) cancel.cancel();
        report(error(ERROR_USER_CANCELED));
        super.onDestroy();
    }

    private JSONObject outcome(String what) {
        try {
            return new JSONObject().put("op", "result").put("id", id).put("outcome", what);
        } catch (Exception impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private JSONObject error(int code) {
        try {
            return outcome("error").put("code", code);
        } catch (Exception impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** Once per request: the first outcome counts. Sent off the main thread, then the view closes. */
    private void report(JSONObject result) {
        if (id == null || !reported.compareAndSet(false, true)) return;
        String text = result.toString();
        new Thread(() -> {
            try {
                PayloadPort.named(PORT).call(text, 2_000L);
            } catch (Exception lost) {
                // The payload's own timeout answers the caller.
            }
        }, "Dayside-confirm-result").start();
        if (!isFinishing()) finish();
    }
}
