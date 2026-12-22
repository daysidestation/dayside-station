package dev.daysidestation.dayside.cap.nfctap.shell;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.nfc.NdefMessage;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.tech.Ndef;
import android.nfc.tech.NfcA;
import android.nfc.tech.MifareUltralight;
import java.util.function.Consumer;

/** Reader callbacks and dispatch intents converge on the main thread. Never submit a tap here. */
final class ManagerReader {
    private static ManagerReader foreground;
    private Activity owner;
    private NfcAdapter adapter;
    private Consumer<String> inspect;
    private int generation;
    private String pending;
    Intent original;
    private long lastSmart = -1;
    private boolean pendingSmart;

    void routeTag(String[] technologies, long now, Runnable feedback, Runnable ordinary) {
        if (java.util.Arrays.asList(technologies).contains("android.nfc.tech.IsoDep")) {
            boolean announce = lastSmart < 0 || now - lastSmart >= 2000;
            lastSmart = now;
            if (announce) feedback.run();
            return;
        }
        lastSmart = -1;
        ordinary.run();
    }

    private void feedback() {
        pendingSmart = owner == null;
        if (!pendingSmart) android.widget.Toast.makeText(owner,
                "Smart card detected. No tag data sent.", android.widget.Toast.LENGTH_SHORT).show();
    }

    static void scan(Tag tag) {
        ManagerReader reader = foreground;
        if (tag == null || reader == null) return;
        reader.routeTag(tag.getTechList(), android.os.SystemClock.elapsedRealtime(), reader::feedback, () -> {
            Intent intent = acceptedIntent(tag);
            if (intent != null) intercept(TapActivity.hex(tag.getId()), intent);
        });
    }

    void enter(Consumer<String> callback) {
        foreground = this;
        inspect = callback;
        if (pending != null) {
            String uid = pending;
            pending = null;
            inspect.accept(uid);
        }
    }

    void start(Activity activity, Consumer<String> callback) {
        owner = activity;
        enter(callback);
        if (pendingSmart) feedback();
        int token = ++generation;
        try {
            adapter = NfcAdapter.getDefaultAdapter(activity);
            if (adapter == null || !adapter.isEnabled()) return;
            adapter.enableReaderMode(activity, tag -> activity.runOnUiThread(() -> {
                if (token != generation || foreground != this || activity.isFinishing()) return;
                scan(tag);
            }), NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_NFC_B
                    | NfcAdapter.FLAG_READER_NFC_F | NfcAdapter.FLAG_READER_NFC_V, null);
        } catch (RuntimeException unavailable) {
            adapter = null;
        }
    }

    void stop() {
        ++generation;
        inspect = null;
        if (adapter != null) {
            try { adapter.disableReaderMode(owner); }
            catch (RuntimeException unavailable) { /* NFC switched off */ }
        }
        adapter = null;
        owner = null;
    }

    // Dispatch can pause the manager before TapActivity receives its intent. Keep the
    // inspection guard until onStop and deliver the scan when this screen resumes.
    void leave() {
        if (foreground == this) foreground = null;
        pending = null;
        original = null;
        pendingSmart = false;
        lastSmart = -1;
    }

    static boolean managing() { return foreground != null; }
    static boolean intercept(String uid, Intent intent) {
        ManagerReader reader = foreground;
        if (reader == null) return false;
        if (uid != null) {
            reader.original = intent;
            if (reader.inspect == null) reader.pending = uid;
            else reader.inspect.accept(uid);
        }
        return true;
    }

    static boolean accepts(boolean nfcA, boolean ultralight, String scheme, String host) {
        return scheme == null && host == null ? nfcA && ultralight
                : "dayside".equals(scheme) && "tap".equals(host);
    }

    static Intent acceptedIntent(Tag tag) {
        try {
            Ndef ndef = Ndef.get(tag);
            NdefMessage message = ndef == null ? null : ndef.getCachedNdefMessage();
            Uri uri = null;
            if (message != null && message.getRecords().length > 0) {
                uri = message.getRecords()[0].toUri();
                if (uri == null || uri.getScheme() == null) return null;
            }
            if (!accepts(NfcA.get(tag) != null, MifareUltralight.get(tag) != null,
                    uri == null ? null : uri.getScheme(), uri == null ? null : uri.getHost())) return null;
            Intent intent = new Intent(uri == null ? NfcAdapter.ACTION_TECH_DISCOVERED : NfcAdapter.ACTION_NDEF_DISCOVERED)
                    .putExtra(NfcAdapter.EXTRA_TAG, tag).putExtra(NfcAdapter.EXTRA_ID, tag.getId());
            if (uri != null) intent.setData(uri).putExtra(NfcAdapter.EXTRA_NDEF_MESSAGES, new NdefMessage[]{message});
            return intent;
        } catch (RuntimeException invalid) {
            return null;
        }
    }
}
