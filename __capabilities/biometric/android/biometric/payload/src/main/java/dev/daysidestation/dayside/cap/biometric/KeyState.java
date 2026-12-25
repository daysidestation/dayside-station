package dev.daysidestation.dayside.cap.biometric;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/**
 * What this install knows of its keys: the id each was enrolled under and the
 * backend's last word on it (pending, active, revoked; refused when enrollment was
 * turned down, with the reason). Kept in one small JSON file beside the payload's state.
 * Holds no key material: the keys never leave the Keystore.
 */
final class KeyState {
    static final String DEVICE = "device";
    static final String BIOMETRIC = "biometric";
    static final String UNLOCK = "unlock";

    static final class Entry {
        final String keyId;
        final String status;
        final String reason;

        Entry(String keyId, String status, String reason) {
            this.keyId = keyId;
            this.status = status;
            this.reason = reason;
        }
    }

    private final File file;
    private JSONObject data;

    KeyState(File file) {
        this.file = file;
    }

    synchronized Entry get(String purpose) {
        JSONObject e = load().optJSONObject(purpose);
        if (e == null) return null;
        String keyId = e.optString("keyId", "");
        return keyId.isEmpty() ? null : new Entry(keyId, e.optString("status", "pending"), e.optString("reason", null));
    }

    synchronized void put(String purpose, String keyId, String status, String reason) {
        try {
            JSONObject e = new JSONObject().put("keyId", keyId).put("status", status);
            if (reason != null) e.put("reason", reason);
            load().put(purpose, e);
            save();
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    synchronized void clear(String purpose) {
        load().remove(purpose);
        save();
    }

    private JSONObject load() {
        if (data != null) return data;
        try {
            data = file.isFile() ? new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8)) : new JSONObject();
        } catch (IOException | JSONException unreadable) {
            data = new JSONObject();
        }
        return data;
    }

    private void save() {
        try {
            File parent = file.getParentFile();
            if (parent != null) parent.mkdirs();
            File tmp = new File(file.getPath() + ".tmp");
            Files.write(tmp.toPath(), data.toString().getBytes(StandardCharsets.UTF_8));
            if (!tmp.renameTo(file)) Files.write(file.toPath(), data.toString().getBytes(StandardCharsets.UTF_8));
        } catch (IOException unwritable) {
            // Kept in memory; the next start enrolls again if it was lost.
        }
    }
}
