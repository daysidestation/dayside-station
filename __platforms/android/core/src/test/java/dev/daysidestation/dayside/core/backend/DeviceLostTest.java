package dev.daysidestation.dayside.core.backend;

import static org.junit.Assert.*;

import fi.iki.elonen.NanoHTTPD;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.function.Consumer;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class DeviceLostTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private final List<Boolean> heard = new ArrayList<>();
    private final Consumer<Boolean> watcher = heard::add;
    private NanoHTTPD server;
    private String url;
    private volatile String body = "{\"code\":\"device_lost\"}";
    private volatile int requests;

    @Before public void setUp() throws Exception {
        DeviceLost.open(tmp.getRoot());
        DeviceLost.watch(watcher);
        server = new NanoHTTPD("127.0.0.1", 0) {
            @Override public Response serve(IHTTPSession session) {
                requests++;
                return newFixedLengthResponse(Response.Status.FORBIDDEN, "application/json", body);
            }
        };
        server.start(5000, false);
        url = "http://127.0.0.1:" + server.getListeningPort() + "/x";
    }

    @After public void tearDown() {
        server.stop();
        DeviceLost.unwatch(watcher);
        DeviceLost.found();
    }

    @Test public void onlyThatCodeOnA403MeansLost() {
        assertTrue(DeviceLost.means(403, "{\"ok\":false,\"code\":\"device_lost\"}"));
        for (String other : new String[] { "{\"code\":\"forbidden\"}", "device_lost", "{\"error\":\"device_lost\"}", "", null }) {
            assertFalse(String.valueOf(other), DeviceLost.means(403, other));
        }
        assertFalse(DeviceLost.means(401, "{\"code\":\"device_lost\"}"));
    }

    @Test public void onceLostNothingMoreIsSentAndAnUploadReadsAsNotSent() throws Exception {
        BackendHttp http = new BackendHttp(() -> "fleet:phone");
        assertEquals(403, http.get(url).status);
        assertTrue(DeviceLost.lost());
        assertEquals(1, requests);
        assertThrows(IOException.class, () -> http.get(url));
        assertThrows(Http.NotSentException.class, () -> http.postJson(url, "{}"));
        File memo = tmp.newFile("memo.m4a");
        assertThrows(Http.NotSentException.class, () -> http.postFile(url, "audio/mp4", memo, Collections.emptyMap()));
        assertEquals("nothing went out", 1, requests);
        assertEquals("the one question that may", 403, http.evenWhenLost().get(url).status);
        assertEquals(Collections.singletonList(true), heard);
    }

    @Test public void anotherRefusalChangesNothing() throws Exception {
        body = "{\"code\":\"forbidden\"}";
        new BackendHttp(() -> "fleet:phone").get(url);
        assertFalse(DeviceLost.lost());
        assertTrue(heard.isEmpty());
    }

    @Test public void itHoldsAcrossARestartUntilFound() {
        DeviceLost.report();
        DeviceLost.report();
        DeviceLost.open(tmp.getRoot());
        assertTrue(DeviceLost.lost());
        DeviceLost.found();
        DeviceLost.open(tmp.getRoot());
        assertFalse(DeviceLost.lost());
        assertEquals("each change once", Arrays.asList(true, false), heard);
    }

    @Test public void registeredCopiesAreEmptiedAndNothingElse() throws Exception {
        File photos = tmp.newFolder("photos"), one = tmp.newFile("held.json"), unsent = tmp.newFile("unsent.json");
        assertTrue(new File(photos, "spring").mkdir());
        Files.write(new File(photos, "spring/01.img").toPath(), new byte[] { 1 });
        DeviceLost.forget(photos);
        DeviceLost.forget(one);
        assertTrue(one.exists());
        DeviceLost.report();
        assertTrue(photos.isDirectory());
        assertEquals(0, photos.list().length);
        assertFalse(one.exists());
        assertTrue(unsent.exists());
    }
}
