package dev.daysidestation.dayside.cap.quickinput.shell;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.ImageFormat;
import android.graphics.SurfaceTexture;
import android.graphics.drawable.GradientDrawable;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Log;
import android.util.Size;
import android.view.Gravity;
import android.view.Surface;
import android.view.TextureView;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.shellkit.Buttons;
import dev.daysidestation.dayside.shellkit.PayloadReady;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.MaxWidthFrame;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.WindowClass;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The meal photo camera: a viewfinder and a shutter, nothing between them and the queue.
 * Each shot goes to the same private draft pipeline the system-camera screen uses (draft,
 * EXIF removed, prepared, queued), but on a background thread and with no review step, so the
 * camera is ready for the next shot the moment the shutter is pressed. What happens to a photo
 * afterwards (replace it, retry it) is on the capture status screen, not a gate before it.
 *
 * If the phone has no usable back camera, this opens the
 * system-camera screen instead, so a capture is never lost to the permission.
 */
public final class MealCameraActivity extends Activity implements TextureView.SurfaceTextureListener {
    private static final String TAG = "Dayside-MealCamera";
    private static final int REQUEST_CAMERA = 17;
    /** Large enough for a meal, small enough to queue and send quickly. */
    private static final long MAX_PIXELS = 12_000_000L;

    private String dest;
    private String label;
    private String owner;
    private CaptureDraftStore store;

    private TextureView view;
    private TextView counter;
    private TextView notice;
    private TextView noticeAction;
    private View shutter;
    private View flash;

    private HandlerThread cameraThread;
    private Handler cameraHandler;
    private volatile CameraDevice camera;
    private volatile CameraCaptureSession session;
    private volatile ImageReader reader;
    /** True between onResume and onPause: a camera that finishes opening after that must be closed again. */
    private volatile boolean active;
    private Size previewSize;
    private int sensorOrientation;
    private boolean flashAvailable;
    private volatile boolean shotInFlight;
    private boolean fellBack;

    private final ExecutorService shots = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "Dayside-meal-shot");
        t.setDaemon(true);
        return t;
    });
    private int queued;
    private int failed;
    /** Shots kept on this phone while no account was bound; sent when the binding is back. UI thread only. */
    private final List<String> held = new ArrayList<>();
    /** Shots taken and still on their way to the queue (or to being kept). */
    private final java.util.concurrent.atomic.AtomicInteger pendingShots = new java.util.concurrent.atomic.AtomicInteger();
    private String lastDraft;

    /**
     * The capture's account is bound to this screen's owner. A shortcut that cold-started the
     * app opens this screen before the payload has bound it: the screen says "Starting up…" on
     * black and opens the camera only once the binding is there (CaptureScopeWait).
     */
    private boolean verified;
    private final CaptureScopeWait bindingWait = new CaptureScopeWait();

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        dest = MemoFiles.dest(getIntent().getStringExtra(MemoFiles.EXTRA_DEST));
        label = MemoFiles.label(getIntent().getStringExtra(MemoFiles.EXTRA_LABEL));
        owner = getIntent().getStringExtra(CaptureScope.EXTRA);
        if (dest == null || !CaptureScope.canOpenCameraSession(owner, state != null)) {
            Toast.makeText(getApplicationContext(), CaptureScopeWait.UNAVAILABLE, Toast.LENGTH_SHORT).show();
            finish();
            return;
        }
        if (label == null) label = "Photo";
        store = new CaptureDraftStore(getFilesDir(), owner);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setStatusBarColor(Color.BLACK);
        getWindow().setNavigationBarColor(Color.BLACK);
        build();
        verified = CaptureScope.currentIs(owner);
        // Unverified, the permission is asked once the account is (bindingReady): one message at a time.
        if (verified) askCameraIfNeeded();
    }

    private void askCameraIfNeeded() {
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.CAMERA}, REQUEST_CAMERA);
        }
    }

    // ── the capture's account ───────────────────────────────────────────────

    /** Wait on the black screen for the payload to start and bind the account; the shutter is off meanwhile. */
    private void awaitBinding() {
        showNotice(PayloadPort.named(MemoFiles.PORT).ready() ? CaptureScopeWait.CHECKING : PayloadReady.STARTING, null, null);
        bindingWait.await(this, owner, this::bindingReady, this::bindingUnavailable, notice);
    }

    private void bindingReady() {
        verified = true;
        sendHeld();
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            hideNotice();
            openWhenReady();
        } else {
            askCameraIfNeeded();
        }
    }

    /**
     * The account could not be confirmed. With nothing taken yet the screen closes with the
     * reason, as before; once photos were taken it stays, says they are kept, and offers the
     * wait again, so a shot is never lost to a payload that is slow to come back.
     */
    private void bindingUnavailable() {
        if (queued == 0 && held.isEmpty() && pendingShots.get() == 0) {
            Toast.makeText(getApplicationContext(), bindingWait.why(), Toast.LENGTH_SHORT).show();
            finish();
            return;
        }
        String what = held.isEmpty() ? bindingWait.why()
                : CaptureScopeWait.heldWords(held.size() == 1 ? "Your photo" : "Your " + held.size() + " photos", bindingWait.why());
        showNotice(what, "Try again", this::awaitBinding);
    }

    /** Shots kept while nothing was bound go to the queue now that their account is. */
    private void sendHeld() {
        // After the screen is gone the kept drafts stay on disk for the photo screen.
        if (held.isEmpty() || shots.isShutdown()) return;
        List<String> ids = new ArrayList<>(held);
        shots.execute(() -> {
            for (String id : ids) {
                boolean sent;
                try {
                    sent = store.sendForCurrentOwner(id);
                } catch (IOException | RuntimeException e) {
                    Log.w(TAG, "kept shot not queued: " + e.getClass().getSimpleName());
                    sent = false;
                }
                if (sent) CaptureFiles.tellPayload(this);
                boolean done = sent;
                runOnUiThread(() -> {
                    if (!done) return;
                    held.remove(id);
                    queued++;
                    lastDraft = id;
                    showCounter();
                });
            }
        });
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    /** The shutter's size, and its distance from the bottom edge. */
    private static final int SHUTTER_DP = 78, SHUTTER_BOTTOM_DP = 48;

    private void build() {
        // The viewfinder is full-bleed; the chrome over it keeps the window class's margins.
        int side = dp(WindowClass.of(this).marginDp());
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        view = new TextureView(this);
        view.setSurfaceTextureListener(this);
        root.addView(view, new FrameLayout.LayoutParams(-1, -1, Gravity.CENTER));
        view.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> fitViewfinder());

        // A white flash over the viewfinder confirms the shot without waiting for anything.
        flash = new View(this);
        flash.setBackgroundColor(Color.WHITE);
        flash.setAlpha(0f);
        root.addView(flash, new FrameLayout.LayoutParams(-1, -1));

        // The top row: close at the start, where the photo goes in the middle, both 48 dp tall.
        FrameLayout top = new FrameLayout(this);
        top.setPadding(side, 0, side, 0);
        TextView close = chip("✕", null);
        close.setTextSize(22);   // a glyph at its own size, not a type role
        close.setContentDescription("Close the camera");
        close.setOnClickListener(v -> finish());
        top.addView(close, new FrameLayout.LayoutParams(dp(Buttons.TEXT_DP), dp(Buttons.TEXT_DP), Gravity.START | Gravity.CENTER_VERTICAL));
        TextView title = chip(label, Type.BODY);
        title.setPadding(dp(Space.L), 0, dp(Space.L), 0);
        top.addView(title, new FrameLayout.LayoutParams(-2, dp(40), Gravity.CENTER));
        FrameLayout.LayoutParams topParams = new FrameLayout.LayoutParams(-1, dp(Buttons.TEXT_DP), Gravity.TOP);
        topParams.topMargin = dp(Space.XXL);
        root.addView(top, topParams);

        counter = chip("", Type.LABEL);
        counter.setPadding(dp(Space.L), 0, dp(Space.L), 0);
        counter.setVisibility(View.GONE);
        counter.setOnClickListener(v -> {
            if (lastDraft != null) CaptureStatusActivity.open(this, owner, lastDraft);
        });
        FrameLayout.LayoutParams counterParams = new FrameLayout.LayoutParams(-2, dp(40), Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        counterParams.bottomMargin = dp(SHUTTER_BOTTOM_DP + SHUTTER_DP + Space.XL);
        root.addView(counter, counterParams);

        // A message with one action, for the states the camera cannot fix by itself; no wider
        // than a readable line on a tablet.
        android.widget.LinearLayout panel = new android.widget.LinearLayout(this);
        panel.setOrientation(android.widget.LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER);
        panel.setPadding(dp(Space.XXL), 0, dp(Space.XXL), 0);
        notice = DaysideTheme.of(this).text(this, "", Type.TITLE, Color.WHITE, false);
        notice.setGravity(Gravity.CENTER);
        notice.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        panel.addView(notice);
        noticeAction = chip("", Type.BODY);
        noticeAction.setPadding(dp(Space.XL), 0, dp(Space.XL), 0);
        android.widget.LinearLayout.LayoutParams actionParams = new android.widget.LinearLayout.LayoutParams(-2, dp(Buttons.TEXT_DP));
        actionParams.topMargin = dp(Space.XL);
        panel.addView(noticeAction, actionParams);
        MaxWidthFrame noticeFrame = new MaxWidthFrame(this, WindowClass.READABLE_MAX_DP);
        noticeFrame.addView(panel, new FrameLayout.LayoutParams(-1, -1));
        noticeFrame.setVisibility(View.GONE);
        noticeFrame.setTag("notice-panel");
        root.addView(noticeFrame, new FrameLayout.LayoutParams(-1, -1, Gravity.CENTER));

        shutter = new View(this);
        GradientDrawable ring = new GradientDrawable();
        ring.setShape(GradientDrawable.OVAL);
        ring.setColor(Color.WHITE);
        ring.setStroke(dp(5), 0x66ffffff);
        shutter.setBackground(ring);
        shutter.setContentDescription("Take photo");
        shutter.setOnClickListener(v -> takePhoto());
        FrameLayout.LayoutParams shutterParams = new FrameLayout.LayoutParams(dp(SHUTTER_DP), dp(SHUTTER_DP), Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        shutterParams.bottomMargin = dp(SHUTTER_BOTTOM_DP);
        root.addView(shutter, shutterParams);
        setContentView(root);
    }

    /** Show a message over the viewfinder with one action; a null label hides the action. */
    private void showNotice(String message, String actionLabel, Runnable action) {
        runOnUiThread(() -> {
            View panel = ((ViewGroup) view.getParent()).findViewWithTag("notice-panel");
            notice.setText(message);
            noticeAction.setVisibility(actionLabel == null ? View.GONE : View.VISIBLE);
            if (actionLabel != null) {
                noticeAction.setText(actionLabel);
                noticeAction.setOnClickListener(v -> action.run());
            }
            panel.setVisibility(View.VISIBLE);
            shutter.setEnabled(false);
            shutter.setAlpha(0.4f);
        });
    }

    private void hideNotice() {
        runOnUiThread(() -> {
            View panel = ((ViewGroup) view.getParent()).findViewWithTag("notice-panel");
            panel.setVisibility(View.GONE);
            shutter.setEnabled(true);
            shutter.setAlpha(1f);
        });
    }

    /**
     * Camera chrome: white words on a translucent black pill, in either theme (it sits on the
     * picture, not on the page), in a type role of the household font. A null role leaves the
     * size to the caller (a glyph).
     */
    private TextView chip(String text, Type type) {
        TextView chip = DaysideTheme.of(this).text(this, text, type == null ? Type.BODY : type, Color.WHITE, false);
        chip.setGravity(Gravity.CENTER);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(0x99000000);
        bg.setCornerRadius(dp(Buttons.TEXT_DP / 2));
        chip.setBackground(bg);
        return chip;
    }

    // ── permission ──────────────────────────────────────────────────────────

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request != REQUEST_CAMERA) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            if (!verified) return;   // the binding wait still shows its line; bindingReady opens the camera
            hideNotice();
            openWhenReady();
        } else {
            showCameraOff();
        }
    }

    /**
     * The permission is off. The phone's own camera app is not a way round it: a build that
     * declares CAMERA must hold it before the system camera will take a picture for it. So the
     * way forward is here: ask again while Android still lets us, otherwise open the app's
     * settings page where it can be switched on.
     */
    private void showCameraOff() {
        boolean canAsk = shouldShowRequestPermissionRationale(Manifest.permission.CAMERA);
        showNotice("Meal photos need the camera.",
                canAsk ? "Allow camera" : "Open settings",
                () -> {
                    if (canAsk) requestPermissions(new String[]{Manifest.permission.CAMERA}, REQUEST_CAMERA);
                    else startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            android.net.Uri.fromParts("package", getPackageName(), null)));
                });
    }

    /** The camera hardware cannot be used here at all: the phone's camera app takes over. */
    private void fallBack(String message) {
        if (fellBack) return;
        fellBack = true;
        if (message != null) Toast.makeText(getApplicationContext(), message, Toast.LENGTH_SHORT).show();
        startActivity(new Intent(this, PhotoCaptureActivity.class).putExtras(getIntent()));
        finish();
    }

    // ── camera ──────────────────────────────────────────────────────────────

    @Override protected void onResume() {
        super.onResume();
        if (store == null) return;
        active = true;
        cameraThread = new HandlerThread("Dayside-camera");
        cameraThread.start();
        cameraHandler = new Handler(cameraThread.getLooper());
        if (!verified) {
            awaitBinding();
            return;
        }
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) hideNotice();
        openWhenReady();
    }

    @Override protected void onPause() {
        active = false;
        bindingWait.cancel();
        closeCamera();
        if (cameraThread != null) {
            cameraThread.quitSafely();
            cameraThread = null;
            cameraHandler = null;
        }
        super.onPause();
    }

    @Override protected void onDestroy() {
        shots.shutdown();
        super.onDestroy();
    }

    private void openWhenReady() {
        if (store == null || !verified || fellBack || camera != null || cameraHandler == null) return;
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return;
        if (view.isAvailable()) openCamera(view.getSurfaceTexture());
    }

    @Override public void onSurfaceTextureAvailable(SurfaceTexture texture, int width, int height) { openWhenReady(); }
    @Override public void onSurfaceTextureSizeChanged(SurfaceTexture texture, int width, int height) { fitViewfinder(); }
    @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture texture) { return true; }
    @Override public void onSurfaceTextureUpdated(SurfaceTexture texture) { }

    private void openCamera(SurfaceTexture texture) {
        CameraManager manager = getSystemService(CameraManager.class);
        try {
            String id = null;
            CameraCharacteristics chosen = null;
            for (String candidate : manager.getCameraIdList()) {
                CameraCharacteristics c = manager.getCameraCharacteristics(candidate);
                Integer facing = c.get(CameraCharacteristics.LENS_FACING);
                if (facing != null && facing == CameraCharacteristics.LENS_FACING_BACK) { id = candidate; chosen = c; break; }
            }
            if (id == null) { fallBack("No back camera found. Using the phone's camera app."); return; }
            StreamConfigurationMap map = chosen.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
            Integer orientation = chosen.get(CameraCharacteristics.SENSOR_ORIENTATION);
            sensorOrientation = orientation == null ? 90 : orientation;
            Boolean flashInfo = chosen.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
            flashAvailable = flashInfo != null && flashInfo;
            if (map == null) { fallBack("The camera could not be read. Using the phone's camera app."); return; }

            Size still = pickStill(map.getOutputSizes(ImageFormat.JPEG));
            previewSize = pickPreview(map.getOutputSizes(SurfaceTexture.class), still);
            if (still == null || previewSize == null) { fallBack("The camera has no usable size. Using the phone's camera app."); return; }
            reader = ImageReader.newInstance(still.getWidth(), still.getHeight(), ImageFormat.JPEG, 2);
            reader.setOnImageAvailableListener(this::onImage, cameraHandler);

            runOnUiThread(this::fitViewfinder);
            texture.setDefaultBufferSize(previewSize.getWidth(), previewSize.getHeight());
            manager.openCamera(id, new CameraDevice.StateCallback() {
                @Override public void onOpened(CameraDevice device) {
                    if (!active) { device.close(); return; }
                    camera = device;
                    startPreview(texture);
                }

                @Override public void onDisconnected(CameraDevice device) {
                    device.close();
                    camera = null;
                    if (active) showNotice("The camera was taken by another app.", "Try again", () -> {
                        hideNotice();
                        openWhenReady();
                    });
                }

                @Override public void onError(CameraDevice device, int error) {
                    device.close();
                    camera = null;
                    Log.w(TAG, "camera error " + error);
                    runOnUiThread(() -> fallBack("The camera could not start. Using the phone's camera app."));
                }
            }, cameraHandler);
        } catch (CameraAccessException | SecurityException e) {
            Log.w(TAG, "could not open the camera: " + e.getClass().getSimpleName());
            fallBack("The camera could not start. Using the phone's camera app.");
        }
    }

    /** The largest 4:3 size under the pixel cap (or the largest overall if none is 4:3). */
    private static Size pickStill(Size[] sizes) {
        if (sizes == null || sizes.length == 0) return null;
        Size best = null;
        for (Size size : sizes) {
            long pixels = (long) size.getWidth() * size.getHeight();
            if (pixels > MAX_PIXELS || size.getWidth() * 3 != size.getHeight() * 4) continue;
            if (best == null || pixels > (long) best.getWidth() * best.getHeight()) best = size;
        }
        if (best != null) return best;
        for (Size size : sizes) {
            long pixels = (long) size.getWidth() * size.getHeight();
            if (pixels <= MAX_PIXELS && (best == null || pixels > (long) best.getWidth() * best.getHeight())) best = size;
        }
        return best != null ? best : sizes[sizes.length - 1];
    }

    /** A preview with the still's aspect ratio, big enough to look sharp but no more than 1080p. */
    private static Size pickPreview(Size[] sizes, Size still) {
        if (sizes == null || sizes.length == 0 || still == null) return null;
        List<Size> fits = new ArrayList<>();
        for (Size size : sizes) {
            if (size.getWidth() * still.getHeight() == size.getHeight() * still.getWidth() && size.getWidth() <= 1920) fits.add(size);
        }
        if (fits.isEmpty()) {
            for (Size size : sizes) if (size.getWidth() <= 1920) fits.add(size);
        }
        if (fits.isEmpty()) return sizes[sizes.length - 1];
        return Collections.max(fits, (a, b) -> Long.compare((long) a.getWidth() * a.getHeight(), (long) b.getWidth() * b.getHeight()));
    }

    /**
     * Keeps the viewfinder's aspect ratio. The view fills the screen and TextureView would stretch
     * the camera's frames to it (circles drawn as ovals), so a transform scales the preview evenly
     * until it covers the view and crops what spills over, centred. Runs again whenever the view's
     * size changes. Portrait only: the preview's long side runs down the screen.
     */
    private void fitViewfinder() {
        if (previewSize == null || view == null) return;
        int viewW = view.getWidth(), viewH = view.getHeight();
        if (viewW <= 0 || viewH <= 0) return;
        view.setTransform(ViewfinderCrop.matrix(viewW, viewH, previewSize.getHeight(), previewSize.getWidth()));
    }

    private void startPreview(SurfaceTexture texture) {
        try {
            Surface preview = new Surface(texture);
            CaptureRequest.Builder request = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
            request.addTarget(preview);
            request.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
            camera.createCaptureSession(java.util.Arrays.asList(preview, reader.getSurface()),
                    new CameraCaptureSession.StateCallback() {
                        @Override public void onConfigured(CameraCaptureSession configured) {
                            if (camera == null) return;
                            session = configured;
                            try {
                                session.setRepeatingRequest(request.build(), null, cameraHandler);
                            } catch (CameraAccessException | IllegalStateException e) {
                                Log.w(TAG, "preview failed: " + e.getClass().getSimpleName());
                            }
                        }

                        @Override public void onConfigureFailed(CameraCaptureSession failedSession) {
                            runOnUiThread(() -> fallBack("The camera could not start. Using the phone's camera app."));
                        }
                    }, cameraHandler);
        } catch (CameraAccessException | IllegalStateException e) {
            Log.w(TAG, "preview setup failed: " + e.getClass().getSimpleName());
            runOnUiThread(() -> fallBack("The camera could not start. Using the phone's camera app."));
        }
    }

    private void closeCamera() {
        try {
            if (session != null) { session.close(); session = null; }
            if (camera != null) { camera.close(); camera = null; }
            if (reader != null) { reader.close(); reader = null; }
        } catch (RuntimeException ignored) {
            // Already closed.
        }
        shotInFlight = false;
    }

    // ── a shot ──────────────────────────────────────────────────────────────

    private void takePhoto() {
        if (shotInFlight || camera == null || session == null) return;
        CaptureScopeWait.Shutter shutter = CaptureScopeWait.shutter(owner, CaptureScope.current());
        if (shutter == CaptureScopeWait.Shutter.REFUSE) {
            // Another account is bound now: this screen's account is no longer the phone's.
            Toast.makeText(getApplicationContext(), CaptureScopeWait.UNAVAILABLE, Toast.LENGTH_SHORT).show();
            finish();
            return;
        }
        // Nothing bound: the payload is restarting (background jobs restart it often). The shot
        // is taken and kept; the shutter waits for the binding to come back.
        if (shutter == CaptureScopeWait.Shutter.TAKE_AND_WAIT) awaitBinding();
        shotInFlight = true;
        flash.setAlpha(0.85f);
        flash.animate().alpha(0f).setDuration(160).start();
        try {
            CaptureRequest.Builder request = camera.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
            request.addTarget(reader.getSurface());
            request.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
            request.set(CaptureRequest.CONTROL_AE_MODE, flashAvailable
                    ? CaptureRequest.CONTROL_AE_MODE_ON_AUTO_FLASH : CaptureRequest.CONTROL_AE_MODE_ON);
            request.set(CaptureRequest.JPEG_ORIENTATION, sensorOrientation);
            session.capture(request.build(), new CameraCaptureSession.CaptureCallback() {
                @Override public void onCaptureFailed(CameraCaptureSession s2, CaptureRequest r, android.hardware.camera2.CaptureFailure f) {
                    shotInFlight = false;
                    failed++;
                    runOnUiThread(MealCameraActivity.this::showCounter);
                }
            }, cameraHandler);
            // A shot that never arrives must not lock the shutter for good.
            cameraHandler.postDelayed(() -> shotInFlight = false, 4000);
        } catch (CameraAccessException | IllegalStateException e) {
            shotInFlight = false;
            Log.w(TAG, "capture failed: " + e.getClass().getSimpleName());
        }
    }

    /** The sensor's JPEG is ready: take its bytes and let go at once so the next shot can start. */
    private void onImage(ImageReader source) {
        byte[] bytes = null;
        Image image = null;
        try {
            image = source.acquireLatestImage();
            if (image != null) {
                ByteBuffer buffer = image.getPlanes()[0].getBuffer();
                bytes = new byte[buffer.remaining()];
                buffer.get(bytes);
            }
        } catch (RuntimeException e) {
            Log.w(TAG, "could not read the shot: " + e.getClass().getSimpleName());
        } finally {
            if (image != null) image.close();
        }
        shotInFlight = false;
        if (bytes == null) {
            failed++;
            runOnUiThread(this::showCounter);
            return;
        }
        byte[] jpeg = bytes;
        pendingShots.incrementAndGet();
        shots.execute(() -> {
            try { queueShot(jpeg); } finally { pendingShots.decrementAndGet(); }
        });
    }

    /**
     * One photo through the private draft pipeline, to the upload queue. Off the main thread.
     * The draft is written for this screen's account whether or not it is bound this moment
     * (the same private staging a restored camera result gets); it is sent only once that
     * account is bound, waiting for a restarting payload if need be. A shot whose account does
     * not come back is kept on this phone as a draft and sent when it does.
     */
    private void queueShot(byte[] jpeg) {
        CaptureDraftStore.Draft draft = null;
        boolean ok = false;
        boolean kept = false;
        File encoded = null;
        try {
            draft = store.create(dest, label, CaptureDraftStore.Kind.PHOTO);
            String id = MemoFiles.newId(System.currentTimeMillis(), new SecureRandom().nextLong());
            String rawName = CaptureFiles.rawName(id, dest);
            File raw = store.cameraFile(rawName);
            File dir = raw.getParentFile();
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Cannot create capture folder");
            try (FileOutputStream out = new FileOutputStream(raw)) { out.write(jpeg); }
            if (!store.recordCameraResult(draft.id, rawName, true)) throw new IOException("camera result refused");
            if (!store.retainCameraResult(draft.id, rawName, true)) throw new IOException("camera result not kept");
            encoded = File.createTempFile("photo-", ".tmp", draft.directory);
            PhotoPlan.Preparation prepared = PhotoPlan.prepare(draft.confirmedPhoto(), encoded, new AndroidPixels());
            if (prepared != PhotoPlan.Preparation.READY) throw new IOException("preparation: " + prepared.name());
            if (!store.acceptPhoto(draft.id, encoded, true)) throw new IOException("photo not accepted");
            long began = android.os.SystemClock.elapsedRealtime();
            while (CaptureScopeWait.keepWaiting(CaptureScope.current(), android.os.SystemClock.elapsedRealtime(), began)) {
                try { Thread.sleep(100); } catch (InterruptedException stop) { Thread.currentThread().interrupt(); break; }
            }
            if (!CaptureScope.currentIs(owner)) {
                kept = true;   // a whole photo on disk for its account: never discarded here
                Log.w(TAG, "shot kept: capture account not bound");
            } else {
                if (!store.sendForCurrentOwner(draft.id)) throw new IOException("not queued");
                CaptureFiles.tellPayload(this);
                ok = true;
            }
        } catch (IOException | RuntimeException e) {
            Log.w(TAG, "shot not queued: " + e.getMessage());
            if (draft != null) {
                try { store.discard(draft.id, true); } catch (IOException | RuntimeException ignored) { /* nothing more to do */ }
            }
        } finally {
            if (encoded != null) encoded.delete();
        }
        String sentId = ok && draft != null ? draft.id : null;
        String keptId = kept && draft != null ? draft.id : null;
        runOnUiThread(() -> {
            if (sentId != null) { queued++; lastDraft = sentId; }
            else if (keptId != null) {
                held.add(keptId);
                // The binding came back while this shot waited out its window: send it now.
                if (CaptureScope.currentIs(owner)) sendHeld();
            }
            else failed++;
            showCounter();
        });
    }

    private void showCounter() {
        if (queued == 0 && failed == 0 && held.isEmpty()) return;
        counter.setVisibility(View.VISIBLE);
        StringBuilder text = new StringBuilder();
        if (queued > 0) text.append("✓ ").append(queued).append(" queued");
        if (!held.isEmpty()) text.append(queued > 0 ? "  ·  " : "").append(held.size()).append(" kept on phone");
        if (failed > 0) text.append(queued > 0 || !held.isEmpty() ? "  ·  " : "").append(failed).append(" not saved");
        if (queued > 0) text.append("  ·  Review");
        counter.setText(text);
    }
}
