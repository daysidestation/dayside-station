package dev.daysidestation.dayside.cap.debugtools;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.view.KeyEvent;

import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.spi.NoteListener;
import dev.daysidestation.dayside.core.testing.FakeShell;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.json.JSONObject;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

public class HandsTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private final List<String> seen = new ArrayList<>();
    /** How many events the screen takes before it is gone. */
    private int takes = Integer.MAX_VALUE;
    private CoreRuntime core;

    @Before public void setUp() throws Exception {
        core = TestCore.create(tmp.newFolder());
        DebugToolsCapability cap = new DebugToolsCapability();
        cap.useHandsForTest(new Hands(new Hands.Front() {
            @Override public boolean motion(int action, double x, double y, boolean page, long downAt, long at) {
                if (action != 3 && takes-- <= 0) return false;
                seen.add(String.format(Locale.ROOT, "%s %.2f,%.2f%s", new String[] { "down", "up", "move", "cancel" }[action], x, y, page ? " page" : ""));
                return true;
            }
            @Override public boolean key(KeyEvent event) { if (takes-- <= 0) return false; seen.add("key"); return true; }
        }, at -> { }));
        core.add(cap);
        core.prepare(new JSONObject());
    }

    private int post(String path, String body) throws Exception { return TestCore.call(core, "POST", path, null, body).getInt("_status"); }

    @Test public void aTapGoesDownAndUpInOnePlace() throws Exception {
        assertEquals(200, post("/debug/touch", "{\"from\":{\"x\":0.5,\"y\":0.25},\"page\":true}"));
        assertEquals(Arrays.asList("down 0.50,0.25 page", "up 0.50,0.25 page"), seen);
    }

    @Test public void aSwipeMovesAllTheWay() throws Exception {
        assertEquals(200, post("/debug/touch", "{\"from\":{\"x\":0,\"y\":1},\"to\":{\"x\":1,\"y\":0},\"ms\":64}"));
        assertEquals(Arrays.asList("down 0.00,1.00", "move 0.25,0.75", "move 0.50,0.50", "move 0.75,0.25", "up 1.00,0.00"), seen);
    }

    @Test public void nothingIsTouchedOutsideTheAppAndNoFingerStaysDown() throws Exception {
        takes = 0;
        assertEquals(409, post("/debug/touch", "{\"from\":{\"x\":0.5,\"y\":0.5}}"));
        assertEquals(409, post("/debug/keys", "{\"key\":\"enter\"}"));
        assertTrue(seen.isEmpty());
        takes = 2;
        assertEquals(409, post("/debug/touch", "{\"from\":{\"x\":0,\"y\":0},\"to\":{\"x\":1,\"y\":0},\"ms\":64}"));
        assertEquals("cancel 1.00,0.00", seen.get(seen.size() - 1));
    }

    @Test public void refusesWhatIsNoGesture() throws Exception {
        for (String body : new String[] { "{}", "{\"from\":{\"x\":2,\"y\":0}}", "{\"from\":{\"x\":0,\"y\":0},\"ms\":99999}" }) assertEquals(body, 400, post("/debug/touch", body));
        for (String body : new String[] { "{}", "{\"key\":\"home\"}", "{\"key\":\"enter\",\"text\":\"a\"}" }) assertEquals(body, 400, post("/debug/keys", body));
        for (String body : new String[] { "{}", "{\"notes\":[]}", "{\"notes\":[{}]}", "{\"notes\":[{\"note\":128}]}" }) assertEquals(body, 400, post("/debug/notes", body));
        assertTrue(seen.isEmpty());
    }

    @Test public void notesSoundInTimeOrderAndAreAllLetGo() throws Exception {
        List<String> heard = new ArrayList<>();
        core.notes().subscribe(new NoteListener() {
            @Override public void noteOn(int note, int velocity, long epochMs, int channel) { heard.add("on " + note); }
            @Override public void noteOff(int note, long epochMs) { heard.add("off " + note); }
        });
        assertEquals(200, post("/debug/notes", "{\"notes\":[{\"note\":64,\"at\":100,\"ms\":50},{\"note\":60,\"ms\":100},{\"note\":60,\"at\":100,\"ms\":80}]}"));
        assertEquals(Arrays.asList("on 60", "off 60", "on 64", "on 60", "off 64", "off 60"), heard);
    }

    @Test public void needsTheToken() {
        for (String path : new String[] { "/debug/touch", "/debug/keys", "/debug/notes" }) {
            assertEquals(401, core.router().dispatch("POST", path, "wrong-token", java.util.Collections.emptyMap(), "{\"key\":\"enter\"}").status);
        }
        assertTrue(seen.isEmpty());
        assertTrue(FakeShell.TOKEN.length() > 0);
    }
}
