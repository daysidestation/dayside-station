package dev.daysidestation.dayside.cap.nativehome;

import android.graphics.SurfaceTexture;
import android.hardware.Camera;
import android.media.MediaRecorder;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Log;

import dev.daysidestation.dayside.core.Replies;
import dev.daysidestation.dayside.core.Router;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.nio.file.Files;
import java.util.UUID;

/** A short, locally retained incident record for a successful USB key unlock. */
@SuppressWarnings("deprecation") // Camera's still-picture API supports the managed Android 10 tablet.
final class UnlockEvidence {
    private static final String TAG = "DaysideKeyEvidence";
    private static final long CLIP_MS = 8_000;
    private static final long RETAIN_MS = 7L * 24 * 60 * 60 * 1000;
    private final File root;
    private long lastPrune;

    UnlockEvidence(File root) { this.root = root; }

    String capture(String keyId, String label) {
        String id = UUID.randomUUID().toString();
        File record = new File(root, id);
        HandlerThread thread = new HandlerThread("usb-unlock-evidence");
        thread.start();
        Handler work = new Handler(thread.getLooper());
        Capture capture = new Capture(record);
        work.post(() -> {
            try {
                prune();
                if (!record.mkdirs()) return;
                JSONObject metadata = new JSONObject().put("id", id).put("keyId", keyId)
                        .put("label", label).put("at", System.currentTimeMillis());
                Files.write(new File(record, "event.json").toPath(),
                        metadata.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
                capture.startAudio();
                capture.startPhoto();
            } catch (Exception e) {
                Log.w(TAG, "Evidence setup failed", e);
            }
        });
        work.postDelayed(() -> {
            try { capture.finish(); }
            finally { thread.quitSafely(); }
        }, CLIP_MS);
        return id;
    }

    synchronized void prune() {
        long now = System.currentTimeMillis();
        if (now - lastPrune < 60 * 60 * 1000L) return;
        lastPrune = now;
        File[] records = root.listFiles();
        if (records == null) return;
        long cutoff = now - RETAIN_MS;
        for (File record : records) {
            if (record.lastModified() >= cutoff) continue;
            File[] contents = record.listFiles();
            if (contents != null) for (File file : contents) file.delete();
            record.delete();
        }
    }

    Router.Response review(Router.Request request) throws Exception {
        if (!"127.0.0.1".equals(request.remote) && !"::1".equals(request.remote)) {
            return Router.Response.error(403, "local_only", "message", null);
        }
        prune();
        String id = request.query.get("id");
        if (id == null) {
            JSONArray list = new JSONArray();
            File[] records = root.listFiles();
            if (records != null) for (File record : records) {
                File event = new File(record, "event.json");
                if (event.isFile()) list.put(new JSONObject(new String(
                        Files.readAllBytes(event.toPath()), java.nio.charset.StandardCharsets.UTF_8)));
            }
            return Router.Response.json(200, Replies.ok().put("events", list))
                    .withHeader("Cache-Control", "no-store");
        }
        if (!id.matches("[a-f0-9-]{36}")) return Router.Response.error(400, "invalid_id", "message", null);
        String media = request.query.get("media");
        boolean photo = "photo".equals(media);
        if (!photo && !"audio".equals(media)) return Router.Response.error(400, "invalid_media", "message", null);
        File file = new File(new File(root, id), photo ? "photo.jpg" : "audio.m4a");
        if (!file.isFile()) return Router.Response.error(404, "media_missing", "message", null);
        return new Router.Response(200, photo ? "image/jpeg" : "audio/mp4", Files.readAllBytes(file.toPath()))
                .withHeader("Cache-Control", "no-store");
    }

    private static final class Capture {
        private final File record;
        private Camera camera;
        private SurfaceTexture preview;
        private MediaRecorder recorder;
        private boolean recording;

        Capture(File record) { this.record = record; }

        void startAudio() {
            try {
                recorder = new MediaRecorder();
                recorder.setAudioSource(MediaRecorder.AudioSource.MIC);
                recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
                recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
                recorder.setAudioEncodingBitRate(64_000);
                recorder.setOutputFile(new File(record, "audio.tmp").getPath());
                recorder.prepare();
                recorder.start();
                recording = true;
            } catch (Exception e) {
                Log.w(TAG, "Microphone unavailable", e);
                finishAudio();
            }
        }

        void startPhoto() {
            try {
                Camera.CameraInfo info = new Camera.CameraInfo();
                for (int i = 0; i < Camera.getNumberOfCameras(); i++) {
                    Camera.getCameraInfo(i, info);
                    if (info.facing != Camera.CameraInfo.CAMERA_FACING_FRONT) continue;
                    camera = Camera.open(i);
                    preview = new SurfaceTexture(0);
                    camera.setPreviewTexture(preview);
                    camera.startPreview();
                    camera.takePicture(null, null, (jpeg, device) -> {
                        try {
                            File pending = new File(record, "photo.tmp");
                            Files.write(pending.toPath(), jpeg);
                            if (!pending.renameTo(new File(record, "photo.jpg"))) pending.delete();
                        } catch (Exception e) {
                            Log.w(TAG, "Photo write failed", e);
                        } finally {
                            closeCamera();
                        }
                    });
                    return;
                }
            } catch (Exception e) {
                Log.w(TAG, "Front camera unavailable", e);
                closeCamera();
            }
        }

        void finish() {
            try { closeCamera(); }
            finally { finishAudio(); }
        }

        private void closeCamera() {
            if (camera != null) {
                camera.release();
                camera = null;
            }
            if (preview != null) {
                preview.release();
                preview = null;
            }
        }

        private void finishAudio() {
            File pending = new File(record, "audio.tmp");
            try {
                if (recording) {
                    recorder.stop();
                    pending.renameTo(new File(record, "audio.m4a"));
                }
            } catch (RuntimeException e) {
                Log.w(TAG, "Audio clip could not be saved", e);
            } finally {
                recording = false;
                if (recorder != null) {
                    recorder.release();
                    recorder = null;
                }
                pending.delete();
            }
        }
    }
}
