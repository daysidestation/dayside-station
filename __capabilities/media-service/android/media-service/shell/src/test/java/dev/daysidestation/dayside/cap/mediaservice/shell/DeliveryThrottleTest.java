package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/**
 * The throttle Plex served on 2026-12-10, replayed through {@link DeliveryWatch}: every 3 s HLS segment
 * held about 6 s, so media ran at about 0.42x wall time. A 2x lecture at 720 must ask for a step within
 * 30-45 s of its start.
 *
 * <p>The player is Media3 1.1.1's {@code DefaultLoadControl}: it starts at 2.5 s and resumes after a
 * rebuffer at 5 s of <i>playout</i> buffered, i.e. 5 and 10 media seconds at 2x. Ticks are the service's
 * (a sample every 2 s, then {@code shouldAsk}). Each ask is assumed to step 720 -> 480 the first time
 * (home's answer to the same asks is checked by DecideQualityStep.throttle.test.mjs), after which the
 * swap starts the item over and the throttle goes on at 480.
 *
 * <p>The asks are kept in {@code src/test/resources/delivery/throttle-2x-720.json}, which the vitest
 * side ({@code __capabilities/playback/server/application/usecases/DecideQualityStep.throttle.test.mjs}) feeds
 * to home's {@code DecideQualityStep}. Rewrite it with {@code DELIVERY_FIXTURE_WRITE=1}.
 */
public class DeliveryThrottleTest {
    static final File FIXTURE = new File("src/test/resources/delivery/throttle-2x-720.json");
    static final double RATE = 2.0;
    static final double SEGMENT_SEC = 3.0;
    /** 0.42x: a 3 s segment every 7.14 s (6 s held, plus the request and transfer). */
    static final long SEGMENT_EVERY_MS = Math.round(SEGMENT_SEC / 0.42 * 1000);
    static final double START_PLAYOUT_SEC = 2.5, RESUME_PLAYOUT_SEC = 5.0;
    static final long STEP_MS = 100, RUN_MS = 300_000;

    /** One run of the simulated player; the asks it made, in order. */
    static JSONArray run() throws Exception {
        DeliveryWatch w = new DeliveryWatch();
        JSONArray asks = new JSONArray();
        JSONArray steps = new JSONArray();
        String rung = "720";
        long t = 0;
        w.setPlaybackRate((float) RATE);
        w.onItem(t);
        // The stream as it stands: segments arrive from streamStart; position and buffered end in media s.
        long streamStart = 0;
        double from = 0, position = 0;
        boolean buffering = true, rebuffer = false;
        for (; t <= RUN_MS; t += STEP_MS) {
            double delivered = from + SEGMENT_SEC * ((t - streamStart) / SEGMENT_EVERY_MS);
            if (buffering) {
                double need = (rebuffer ? RESUME_PLAYOUT_SEC : START_PLAYOUT_SEC) * RATE;
                if (delivered - position >= need) { buffering = false; w.onReady(t); }
            } else {
                position = Math.min(delivered, position + RATE * STEP_MS / 1000.0);
                if (position >= delivered) {
                    buffering = true;
                    rebuffer = true;
                    w.onBuffering(t, true, delivered - position, delivered);
                }
            }
            if (t > 0 && t % DeliveryWatch.SAMPLE_EVERY_MS == 0) {
                w.sample(t, !buffering, delivered - position, delivered);
                if (w.shouldAsk(t)) {
                    asks.put(new JSONObject().put("atMs", t).put("current", rung)
                            .put("steps", new JSONArray(steps.toString())).put("evidence", w.body(t)));
                    if (steps.length() == 0) {
                        // Home steps 720 -> 480: the swap is a new item at the same place, its buffer gone.
                        steps.put(new JSONObject().put("atMs", t));
                        rung = "480";
                        w.onItem(t);
                        streamStart = t;
                        from = position;
                        buffering = true;
                        rebuffer = false;
                    }
                }
            }
        }
        return asks;
    }

    @Test public void aTwoTimesLectureAtSevenTwentyAsksWithinThirtyToFortyFiveSeconds() throws Exception {
        JSONArray asks = run();
        assertTrue("no ask at all", asks.length() > 0);
        long first = asks.getJSONObject(0).getLong("atMs");
        assertTrue("first ask at " + first + " ms", first >= 30_000 && first <= 45_000);
    }

    @Test public void theAsksMatchTheFixtureHomeIsCheckedAgainst() throws Exception {
        JSONObject now = new JSONObject()
                .put("pattern", "2026-12-10 Plex throttle: 3 s segments every " + SEGMENT_EVERY_MS + " ms (0.42x), played at 2x from 720")
                .put("playbackRate", RATE)
                .put("asks", run());
        String text = now.toString(2) + "\n";
        if (System.getenv("DELIVERY_FIXTURE_WRITE") != null) {
            FIXTURE.getParentFile().mkdirs();
            Files.write(FIXTURE.toPath(), text.getBytes(StandardCharsets.UTF_8));
        }
        assertTrue("missing " + FIXTURE + ": run with DELIVERY_FIXTURE_WRITE=1", FIXTURE.exists());
        String kept = new String(Files.readAllBytes(FIXTURE.toPath()), StandardCharsets.UTF_8);
        assertEquals("the fixture is stale: run with DELIVERY_FIXTURE_WRITE=1", new JSONObject(kept).toString(), now.toString());
    }
}
