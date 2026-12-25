package dev.daysidestation.dayside.cap.audiorecorder;

import android.content.Context;
import android.content.pm.PackageManager;
import android.os.PowerManager;

import dev.daysidestation.dayside.core.Capability;
import dev.daysidestation.dayside.core.CoreContext;
import dev.daysidestation.dayside.core.LogEvents;
import dev.daysidestation.dayside.core.Replies;
import dev.daysidestation.dayside.core.Router;
import dev.daysidestation.dayside.core.StatusBoard;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.backend.BackendHttp;
import dev.daysidestation.dayside.core.spi.PianoKioskTools;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;

/** Long recordings of the room. The page's tool and three control routes; the work is RoomRecorder's and Sender's. */
public final class AudioRecorderCapability implements Capability {
    private CoreContext core;
    private Backend backend;
    private volatile RoomRecorder recorder;
    private volatile Sender sender;
    private volatile Context context;

    @Override public String name() { return "audio-recorder"; }

    @Override public void register(CoreContext core) {
        this.core = core;
        backend = Backend.from(core);
        core.services().provide(PianoKioskTools.Recorder.class, this::request);
        core.router().route("GET", "/recorder", req -> reply("status"));
        core.router().route("POST", "/recorder/start", req -> reply("start"));
        core.router().route("POST", "/recorder/stop", req -> reply("stop"));
        core.status().add(StatusBoard.Surface.STATUS, name(), into -> into.put("recorder", request("status")));
    }

    private Router.Response reply(String action) throws JSONException {
        JSONObject answer = request(action);
        return Router.Response.json(answer.getBoolean("ok") ? 200 : 409, answer);
    }

    /** {ok, recording, ...status}, with {@code error} when a start was refused. */
    private JSONObject request(String action) throws JSONException {
        RoomRecorder r = recorder;
        Sender s = sender;
        if (r == null || s == null) return new JSONObject().put("ok", false).put("recording", false).put("error", "not_ready");
        String error = null;
        switch (action) {
            case "status": break;
            case "start": error = allowed() ? r.start() : "permission_missing"; break;
            case "stop": r.stop(); break;
            default: error = "unknown_action";
        }
        JSONObject answer = r.status().put("ok", error == null);
        if (error != null) answer.put("error", error);
        s.report(answer);
        return answer;
    }

    private boolean allowed() {
        return context.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    @Override public void start() {
        Context shell = (Context) core.shell().context();
        // JVM tests boot every capability with no Android context: there is no microphone.
        if (shell == null) return;
        final Context app = shell.getApplicationContext();
        context = app;
        File root = new File(app.getFilesDir(), "room-recordings");
        root.mkdirs();
        PowerManager.WakeLock lock = ((PowerManager) app.getSystemService(Context.POWER_SERVICE))
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "dayside:room-recorder");
        lock.setReferenceCounted(false);
        RoomRecorder.Events events = (event, level, data) -> LogEvents.emit(event, level, data);
        RoomRecorder r = new RoomRecorder(root, () -> new AndroidMicrophone(app), System::currentTimeMillis, root::getUsableSpace,
                on -> { if (on) lock.acquire(RoomRecorder.MAX_MS + 60_000); else if (lock.isHeld()) lock.release(); },
                events, () -> { Sender s = sender; if (s != null) s.ask(); });
        Sender s = new Sender(root, r, new BackendHttp(backend::deviceHeader), backend::url, events);
        recorder = r;
        sender = s;
        r.resume();
        s.start();
    }

    @Override public void stop() {
        RoomRecorder r = recorder;
        Sender s = sender;
        recorder = null;
        sender = null;
        if (s != null) s.stop();
        if (r != null) r.suspend();
    }
}
