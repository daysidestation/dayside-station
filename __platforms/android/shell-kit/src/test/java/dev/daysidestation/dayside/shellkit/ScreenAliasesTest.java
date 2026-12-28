package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.SharedPreferences;

import org.junit.Before;
import org.junit.Test;

import java.lang.reflect.Proxy;
import java.util.HashMap;
import java.util.Map;

/** Home merged two screens: what the phone saved under the older id is the new screen. */
public class ScreenAliasesTest {
    private static final String MERGED = "[{\"id\":\"den-tv\",\"name\":\"Den\",\"shortName\":\"Den\",\"preposition\":\"in\",\"aliases\":[\"den-monitor\"]},"
            + "{\"id\":\"green\",\"name\":\"Green\",\"type\":\"speaker\"}]";

    /** Preferences in memory: strings are all that is read and written here. */
    private static SharedPreferences prefs(Map<String, Object> values) {
        Object[] edit = new Object[1];
        edit[0] = Proxy.newProxyInstance(ScreenAliasesTest.class.getClassLoader(), new Class<?>[] { SharedPreferences.Editor.class }, (p, m, a) -> {
            if (m.getName().startsWith("put")) values.put((String) a[0], a[1]);
            if (m.getName().equals("remove")) values.remove(a[0]);
            return m.getName().equals("commit") ? true : m.getName().equals("apply") ? null : p;
        });
        return (SharedPreferences) Proxy.newProxyInstance(ScreenAliasesTest.class.getClassLoader(), new Class<?>[] { SharedPreferences.class }, (p, m, a) -> {
            switch (m.getName()) {
                case "getAll": return new HashMap<>(values);
                case "edit": return edit[0];
                case "contains": return values.containsKey(a[0]);
                default: return values.getOrDefault(a[0], a[1]);
            }
        });
    }

    private static final class Phone extends ContextWrapper {
        final Map<String, Map<String, Object>> files = new HashMap<>();
        Phone() { super(null); }
        Map<String, Object> file(String name) { return files.computeIfAbsent(name, n -> new HashMap<>()); }
        @Override public SharedPreferences getSharedPreferences(String name, int mode) { return prefs(file(name)); }
        @Override public Context getApplicationContext() { return this; }
        @Override public void sendBroadcast(Intent intent) { }
        @Override public String getPackageName() { return "phone"; }
    }

    private final Phone phone = new Phone();

    @Before public void saved() {
        phone.file("dayside.remote").put("device", "den-monitor");
        phone.file("dayside.remote").put("name", "Den Monitor");
        phone.file("dayside.remote").put("snap.den-monitor", "{}");
        phone.file("dayside.remote").put("snap.green", "{}");
        phone.file("dayside.nowplaying").put("target", "den-monitor");
        phone.file("dayside.browse").put("play.target.id", "den-monitor");
        phone.file("dayside.browse").put("play.target.name", "Den Monitor");
        phone.file("dayside.browse").put("play.target.over", "den-monitor");
        phone.file("dayside.browse").put("search", "den-monitor");
        phone.file("dayside_buttons").put("button.7.target", "den-monitor");
        phone.file("dayside_buttons").put("button.7.targetName", "Den Monitor");
        phone.file("dayside_buttons").put("button.8.target", "green");
        phone.file("dayside.speaker-widget").put("w.7.device", "den-monitor");
        WatchList.clearForTests();
        WatchList.add(phone, "den-monitor", "Den Monitor");
        WatchList.add(phone, "green", "Green");
        WatchList.add(phone, "den-tv", "Den");
    }

    @Test public void everythingSavedUnderTheOlderIdBecomesTheNewScreen() {
        int[] told = {0};
        WatchList.listen(() -> told[0]++);
        ScreenAliases.save(phone, MERGED);
        assertEquals("den-tv", phone.file("dayside.remote").get("device"));
        assertEquals("Den", phone.file("dayside.remote").get("name"));
        assertFalse("what the older one was doing is not this screen's", phone.file("dayside.remote").containsKey("snap.den-monitor"));
        assertTrue(phone.file("dayside.remote").containsKey("snap.green"));
        assertEquals("den-tv", phone.file("dayside.nowplaying").get("target"));
        assertEquals("Den", phone.file("dayside.nowplaying").get("name:den-tv"));
        assertEquals("den-tv", phone.file("dayside.browse").get("play.target.id"));
        assertEquals("Den", phone.file("dayside.browse").get("play.target.name"));
        assertEquals("in", phone.file("dayside.browse").get("play.target.prep"));
        assertEquals("den-tv", phone.file("dayside.browse").get("play.target.over"));
        assertEquals("only a saved screen is corrected", "den-monitor", phone.file("dayside.browse").get("search"));
        assertEquals("den-tv", phone.file("dayside_buttons").get("button.7.target"));
        assertEquals("Den", phone.file("dayside_buttons").get("button.7.targetName"));
        assertEquals("green", phone.file("dayside_buttons").get("button.8.target"));
        assertEquals("den-tv", phone.file("dayside.speaker-widget").get("w.7.device"));
        assertEquals("the remote and the mini player hear of it", 1, told[0]);
        ScreenAliases.save(phone, MERGED);
        assertEquals("nothing left to correct", 1, told[0]);
    }

    @Test public void aPhoneThatWatchedBothWatchesOne() {
        ScreenAliases.save(phone, MERGED);
        assertEquals(2, WatchList.all(phone).size());
        assertEquals("den-tv", WatchList.all(phone).get(0).id);
        assertEquals("green", WatchList.all(phone).get(1).id);
        WatchList.clearForTests();
    }

    @Test public void aNotificationDrawnBeforeTheListOpensTheNewScreen() {
        assertEquals("no list yet", "den-monitor", ScreenAliases.now(phone, "den-monitor"));
        ScreenAliases.save(phone, MERGED);
        assertEquals("den-tv", ScreenAliases.now(phone, "den-monitor"));
        assertEquals("den-tv", ScreenAliases.now(phone, "den-tv"));
        assertEquals("local", ScreenAliases.now(phone, "local"));
    }

    @Test public void withNoListTheSavedChoiceStays() {
        ScreenAliases.save(phone, null);
        ScreenAliases.save(phone, "not a list");
        ScreenAliases.save(phone, "[{\"id\":\"den-tv\",\"name\":\"Den\"}]");
        assertEquals("den-monitor", phone.file("dayside.remote").get("device"));
        assertEquals("den-monitor", phone.file("dayside_buttons").get("button.7.target"));
        assertEquals(3, WatchList.all(phone).size());
    }
}
