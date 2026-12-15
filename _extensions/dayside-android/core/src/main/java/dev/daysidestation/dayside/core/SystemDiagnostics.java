package dev.daysidestation.dayside.core;

import android.os.SystemClock;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;

/**
 * SystemDiagnostics — one consolidated snapshot of what the app can see, served by
 * the control server at GET /diagnostics (CoreRuntime; {@code not_ready} until the
 * payload has started). {@link #snapshot} returns:
 *
 *   • time     — wall clock (epochMs, iso, timezone) and uptimeMs since boot.
 *   • cpu      — this process's own threads ({@link ProcStats}, a 500 ms sample).
 *   • device   — {@link DeviceProbe#info}: build, memory, battery.
 *   • thermal  — the readable /sys/class/thermal zones, or a note when none are.
 *   • crash    — the last recorded crash ({@link CrashLog}).
 *
 * plus one section per capability that contributes to the DIAGNOSTICS surface of the
 * {@link StatusBoard}, named after it.
 *
 * Nothing here throws: every section degrades to an {error|note} field so a single
 * SELinux-blocked read (e.g. thermal on this Knox build) never sinks the whole call.
 */
public final class SystemDiagnostics {

    private SystemDiagnostics() { }

    public static JSONObject snapshot(android.content.Context ctx, StatusBoard board) {
        JSONObject o = new JSONObject();
        try {
            o.put("ok", true);
            o.put("time", time());
            o.put("cpu", safe(() -> ProcStats.sample(500)));
            o.put("device", safe(() -> DeviceProbe.info(ctx)));
            o.put("thermal", safe(SystemDiagnostics::thermal));
            o.put("crash", safe(CrashLog::read));
            // One section per capability, named after it.
            board.collect(StatusBoard.Surface.DIAGNOSTICS, o);
        } catch (Exception e) {
            try { o.put("ok", false).put("error", String.valueOf(e.getMessage())); } catch (Exception ignored) { }
        }
        return o;
    }

    private static JSONObject time() throws Exception {
        JSONObject o = new JSONObject();
        long wall = System.currentTimeMillis();
        o.put("epochMs", wall);
        o.put("iso", new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssZ", java.util.Locale.US).format(new java.util.Date(wall)));
        o.put("timezone", java.util.TimeZone.getDefault().getID());
        o.put("uptimeMs", SystemClock.elapsedRealtime());
        return o;
    }

    /**
     * Best-effort SoC/CPU/battery thermal-zone temps. On this Knox Android 10 an
     * untrusted_app may be SELinux-denied /sys/class/thermal — so we try, and if
     * nothing reads, we say so rather than pretend. Battery temp always available
     * via DeviceProbe (framework API), so that path is a guaranteed fallback.
     */
    private static JSONObject thermal() throws Exception {
        JSONObject o = new JSONObject();
        JSONArray zones = new JSONArray();
        int readable = 0;
        File base = new File("/sys/class/thermal");
        String[] names = base.list();
        if (names != null) {
            for (String n : names) {
                if (!n.startsWith("thermal_zone")) continue;
                String type = readTrim(new File(base, n + "/type"));
                String raw = readTrim(new File(base, n + "/temp"));
                if (raw == null) continue;
                try {
                    long milli = Long.parseLong(raw.trim());
                    // Zones report in mixed scales on this SoC (PMIC in milli-°C ≈ 36800;
                    // tsens sensors in a ×10 scale ≈ 325000 for ~32.5°C). Normalize by
                    // repeatedly /10 until the value is a plausible device temperature
                    // (< 150°C), so no zone reports a nonsense 325°C.
                    double c = milli;
                    while (Math.abs(c) > 150) c /= 10.0;
                    JSONObject z = new JSONObject();
                    z.put("zone", n);
                    z.put("type", type == null ? n : type);
                    z.put("tempC", Math.round(c * 10) / 10.0);
                    zones.put(z);
                    readable++;
                } catch (NumberFormatException ignored) { }
            }
        }
        o.put("zones", zones);
        o.put("readableZones", readable);
        if (readable == 0) o.put("note", "no thermal_zone readable (SELinux-denied on this build); see device.battery.temperatureC");
        return o;
    }

    // --- helpers ---

    private interface Supplier { JSONObject get() throws Exception; }

    /** Run a section, returning its JSON or {error:…} — never propagates. */
    private static JSONObject safe(Supplier s) {
        try { return s.get(); }
        catch (Throwable t) {
            JSONObject e = new JSONObject();
            try { e.put("error", String.valueOf(t.getMessage())); } catch (Exception ignored) { }
            return e;
        }
    }

    private static String readTrim(File f) {
        if (f == null || !f.exists()) return null;
        try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
            byte[] b = new byte[128];
            int n = raf.read(b);
            return n > 0 ? new String(b, 0, n, StandardCharsets.UTF_8).trim() : null;
        } catch (Exception e) { return null; }
    }
}
