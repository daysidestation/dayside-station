package dev.daysidestation.dayside.cap.nfctap.shell;

import android.app.Activity;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputFilter;
import android.text.InputType;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Foreground only. A second discovery can never replace a card in a running enrollment. */
public final class OtpActivity extends Activity {
    private static final String UNKNOWN =
            "The credential may be active. Verify it before enrolling again.";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler timer = new Handler(Looper.getMainLooper());
    private LinearLayout page;
    private NfcAdapter adapter;
    private OtpScreen flow;
    private final OtpReader reader = new OtpReader(this::enableReader, () -> adapter.disableReaderMode(this));
    private volatile boolean resumed;
    // ConfirmActivity can return the signature just before this activity resumes.
    private final android.os.ConditionVariable foreground = new android.os.ConditionVariable();
    private boolean scanned, programming, confirming, written;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        ScrollView scroll = new ScrollView(this);
        page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.round(24 * getResources().getDisplayMetrics().density);
        page.setPadding(pad, pad, pad, pad);
        page.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        scroll.addView(page);
        setContentView(scroll);
        adapter = NfcAdapter.getDefaultAdapter(this);
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::close);
        }
        if (saved != null) end("Session closed. " + UNKNOWN);
        else if (adapter == null || !adapter.isEnabled()) end("Enable NFC on a compatible phone. Nothing changed.");
        else {
            var factory = OtpScreen.FACTORY.get();
            if (factory == null) {
                end("OTP programming unavailable. Nothing changed.");
                return;
            }
            flow = factory.apply(() -> reader.live() && foreground.block(2000) && reader.live() && resumed);
            show("Hold an OTP card against this phone to check support. Keep it there until programming finishes.\n\n"
                    + flow.supportStatus());
            timer.postDelayed(() -> end(confirming ? UNKNOWN : "Session expired. Start again."), 180000);
        }
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        foreground.open();
        try {
            reader.resume();
        } catch (RuntimeException unavailable) { end("NFC unavailable. Nothing changed."); }
    }

    private void enableReader() {
        adapter.enableReaderMode(this, tag -> runOnUiThread(() -> found(tag)),
                NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_NFC_B
                | NfcAdapter.FLAG_READER_NFC_F | NfcAdapter.FLAG_READER_NFC_V
                | NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK, null);
    }

    @Override protected void onPause() {
        foreground.close();
        resumed = false;
        reader.pause();
        // The translucent biometric activity pauses this screen until the proof returns.
        if (reader.live() && !programming) end(confirming ? UNKNOWN : "Session closed.");
        super.onPause();
    }

    @Override protected void onStop() {
        if (reader.live()) end(confirming ? UNKNOWN : "Session closed.");
        super.onStop();
    }

    private void found(Tag tag) {
        if (!reader.live() || !resumed) return;
        if (written) return;
        if (scanned) {
            if (!confirming) end("Card session changed. Start again.");
            return;
        }
        scanned = true;
        show("Checking card support…");
        runStep(() -> {
            String model = flow.scan(tag);
            if (model == null) return () -> end(flow.supportStatus() + " No verified writer for this card. Nothing changed.");
            List<String> owners = flow.owners();
            return () -> {
                show(model + " — Choose the user or role for this card.");
                for (int i = 0; i < owners.size(); i++) {
                    int index = i;
                    button(owners.get(i), () -> {
                        show("Programming replaces the existing key on this card. Existing codes may stop working even "
                                + "if enrollment fails. Program for " + owners.get(index) + "?");
                        button("Replace key and program", () -> program(index));
                    });
                }
            };
        });
    }

    private void program(int index) {
        programming = true;
        show("Confirm with biometrics. Keep the card still.");
        runStep(() -> {
            flow.program(index);
            return () -> {
                programming = false;
                written = true;
                enterCode("Enter the six digits displayed on the card.");
            };
        });
    }

    private void enterCode(String prompt) {
        confirming = false;
        show(prompt);
        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        input.setImeOptions(EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        input.setSaveEnabled(false);
        input.setLongClickable(false);
        input.setFilters(new InputFilter[]{new InputFilter.LengthFilter(6)});
        page.addView(input);
        button("Confirm and activate", () -> {
            String code = input.getText().toString();
            if (!code.matches("[0-9]{6}")) return;
            input.setText("");
            confirming = true;
            show("Checking code… " + UNKNOWN);
            runStep(() -> {
                int result = flow.confirm(code);
                return () -> {
                    if (result > 0) enterCode("Wrong code. Attempts remaining " + result);
                    else end(result == 0 ? "OTP card activated." : UNKNOWN);
                };
            });
        });
    }

    private interface Step { Runnable execute() throws Exception; }

    private void runStep(Step step) {
        worker.execute(() -> {
            try {
                Runnable update = step.execute();
                runOnUiThread(() -> { if (reader.live()) update.run(); });
            } catch (Exception failure) {
                runOnUiThread(() -> {
                    if (reader.live()) end("Enrollment stopped. Check card contact, permissions and connection. "
                            + "A programming attempt may have replaced the card key.");
                });
            }
        });
    }

    @Override public void onBackPressed() { close(); }

    private void close() {
        end(confirming ? UNKNOWN : "Session closed.");
        finish();
    }

    private void end(String message) {
        if (!reader.live()) return;
        reader.end();
        foreground.open();
        timer.removeCallbacksAndMessages(null);
        worker.execute(() -> { if (flow != null) flow.cancel(); });
        worker.shutdown();
        show(message);
    }

    private void show(String message) {
        page.removeAllViews();
        TextView text = new TextView(this);
        text.setTextSize(18);
        text.setText(message);
        page.addView(text);
        button(reader.live() && !confirming ? "Cancel" : "Close", this::close);
    }

    private void button(String label, Runnable action) {
        Button button = new Button(this);
        button.setText(label);
        button.setOnClickListener(v -> action.run());
        page.addView(button);
    }
}
