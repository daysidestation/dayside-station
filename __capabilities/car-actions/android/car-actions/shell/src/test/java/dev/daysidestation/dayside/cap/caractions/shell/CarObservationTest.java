package dev.daysidestation.dayside.cap.caractions.shell;

import static org.junit.Assert.*;
import dev.daysidestation.dayside.api.PayloadPort;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.nio.file.Files;
import java.io.File;
import org.json.JSONObject;
import org.json.JSONArray;
import org.junit.Test;

public class CarObservationTest {
    @Test public void resumedAuthorizedHostThenPause() throws Exception {
        LinkedBlockingQueue<String> sent = new LinkedBlockingQueue<>();
        PayloadPort.Handler handler = message -> { sent.add(message); return "{}"; };
        PayloadPort port = PayloadPort.named("media");
        port.attach(handler);
        AtomicLong time = new AtomicLong(600);
        java.util.concurrent.atomic.AtomicBoolean allowed = new java.util.concurrent.atomic.AtomicBoolean();
        CarObservation observer = new CarObservation(allowed::get,time::get);
        try {
            observer.onResume(null);
            observer.onPause(null);
            assertTrue(sent.isEmpty());
            allowed.set(true);
            observer.onResume(null);
            JSONObject first = new JSONObject(sent.poll(2,TimeUnit.SECONDS));
            time.set(800);
            observer.onPause(null);
            JSONObject last = new JSONObject(sent.poll(2,TimeUnit.SECONDS));
            File fixture = new File("../../../../../tests/unit/deviceActivity/car-window.json");
            JSONArray captured = new JSONArray().put(first).put(last);
            assertEquals(new JSONArray(new String(Files.readAllBytes(fixture.toPath()))).toString(),captured.toString());
        } finally {
            observer.onDestroy(null);
            port.detach(handler);
        }
    }
}
