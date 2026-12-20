package dev.daysidestation.dayside.cap.nfctap.shell;

import dev.daysidestation.dayside.shellkit.R;
import android.content.Intent;
import android.nfc.NfcAdapter;
import android.nfc.tech.IsoDep;
import android.os.Bundle;

/** Explicit first scan. Skip the NDEF probe that times out on some powered cards. */
public final class CardRegistrationActivity extends CardSheet {
    private NfcAdapter adapter;
    private boolean reading;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        adapter = NfcAdapter.getDefaultAdapter(this);
    }

    private void scanMenu(String message) {
        heading("OTP cards", message);
        row(R.drawable.dayside_ic_person, "Card assignments", "Choose people or a household role",
                () -> startActivity(new Intent(this, AssignmentActivity.class)));
        boolean auto = CardMenuActivity.enabled(this);
        row(R.drawable.dayside_ic_on_phone, "Automatic menu · " + (auto ? "On" : "Off"),
                auto ? "Tap to use this scanner only" : "Tap to open linked cards from other apps", () -> {
                    CardMenuActivity.listen(this, !auto);
                    scanMenu(message);
                });
        row(R.drawable.dayside_ic_key, "Program a card", "Check whether Dayside can write the card",
                () -> startActivity(new Intent(this, OtpActivity.class)));
        secondary("Close", this::finish, false);
    }

    @Override protected void onResume() {
        super.onResume();
        if (adapter == null || !adapter.isEnabled()) {
            scanMenu("Turn on NFC to scan your card.");
            return;
        }
        scanMenu("Ready to scan. Press the card’s button and hold it against the back of your phone.");
        reading = true;
        adapter.enableReaderMode(this, tag -> runOnUiThread(() -> {
            if (!reading || isFinishing()) return;
            if (IsoDep.get(tag) == null) {
                scanMenu("This is not an ISO-DEP card. Try your OTP card.");
                return;
            }
            reading = false;
            startActivity(new Intent(this, CardMenuActivity.class)
                    .putExtra(CardMenuActivity.LEARN, true)
                    .setAction(NfcAdapter.ACTION_TECH_DISCOVERED).putExtra(NfcAdapter.EXTRA_TAG, tag));
            finish();
        }), NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK, null);
    }

    @Override protected void onPause() {
        reading = false;
        if (adapter != null) adapter.disableReaderMode(this);
        super.onPause();
    }
}
