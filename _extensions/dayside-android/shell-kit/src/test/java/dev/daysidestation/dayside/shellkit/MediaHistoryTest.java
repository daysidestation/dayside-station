package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import android.content.ContextWrapper;
import android.content.SharedPreferences;
import dev.daysidestation.dayside.api.MediaPartition;
import java.lang.reflect.Proxy;
import java.util.HashMap;
import java.util.Map;
import org.junit.After;
import org.junit.Test;

public class MediaHistoryTest {
    private static final String OWNER = "ab".repeat(32);
    private static final String OTHER = "cd".repeat(32);
    private final Phone phone = new Phone();

    @After public void reset() { MediaPartition.unenrolled(); }

    @Test public void offlineViewsFollowOnlyTheVerifiedOwner() {
        MediaPartition.unenrolled();
        phone.file("dayside.home").put("continue", "shared");
        phone.file("dayside.browse").put("libShelves", "shared");
        phone.file("dayside_buttons").put("resume.id", "shared");
        phone.file("dayside_buttons").put("staged_playlist.music", "Music");
        assertHistory("shared");

        MediaPartition.applyPhoneBinding(true, true, OWNER, Long.MAX_VALUE - 1);
        assertHistory(null);
        MediaHistory first = new MediaHistory();
        String warmShelf = first.memoryKey("shelf");
        first.home(phone).edit().putString("continue", "first").putString("watching", "film").apply();
        first.browse(phone).edit().putString("libShelves", "first").putString("recent", "query").apply();
        DrivingRadioSettings radio = new DrivingRadioSettings(phone);
        radio.rememberLast("first", "Title", "By", "Art", true, true);
        MediaPartition.applyPhoneBinding(true, true, OWNER, Long.MAX_VALUE);
        assertHistory("first");
        assertEquals(warmShelf, new MediaHistory().memoryKey("shelf"));
        assertArrayEquals(new String[]{"first", "Title", "By", "Art"}, radio.last());
        assertTrue(radio.lastWasVideo());
        assertTrue(radio.lastWasLong());

        MediaPartition.applyPhoneBinding(true, true, OTHER, Long.MAX_VALUE);
        // A delayed result from the old activity must never land in the new owner's files.
        first.home(phone).edit().putString("watching", "late").apply();
        first.browse(phone).edit().putString("recent", "late").apply();
        radio.rememberLast("late", "", "", "");
        assertNull(radio.last());
        assertFalse(radio.lastWasVideo());
        assertFalse(radio.lastWasLong());
        assertNotEquals(warmShelf, new MediaHistory().memoryKey("shelf"));
        assertHistory(null);
        new DrivingRadioSettings(phone).rememberLast("second", "", "", "");

        MediaPartition.applyPhoneBinding(true, false, "", 0);
        assertHistory(null);
        // Reload persisted credentials offline, with a fresh screen and no server reply.
        MediaPartition.applyPhoneBinding(true, true, OWNER, Long.MAX_VALUE);
        assertHistory("first");
        MediaPartition.applyPhoneBinding(true, true, OWNER, 0);
        assertHistory(null);
        MediaPartition.applyPhoneBinding(false, false, "", 0);
        assertHistory("shared");
    }

    private void assertHistory(String expected) {
        MediaHistory views = new MediaHistory();
        assertEquals(expected, views.home(phone).getString("continue", null));
        assertEquals(expected, views.browse(phone).getString("libShelves", null));
        DrivingRadioSettings radio = new DrivingRadioSettings(phone);
        String[] last = radio.last();
        assertEquals(expected, last == null ? null : last[0]);
        if (expected == null) {
            assertFalse(views.home(phone).contains("watching"));
            assertFalse(views.browse(phone).contains("recent"));
        }
        assertTrue(radio.isStaged("music"));
    }

    /** Persist the values across component construction, keyed by the Android file name. */
    private static final class Phone extends ContextWrapper {
        final Map<String, Map<String, Object>> files = new HashMap<>();
        Phone() { super(null); }
        Map<String, Object> file(String name) { return files.computeIfAbsent(name, key -> new HashMap<>()); }
        @Override public SharedPreferences getSharedPreferences(String name, int mode) {
            Map<String, Object> values = file(name);
            return (SharedPreferences) Proxy.newProxyInstance(Phone.class.getClassLoader(),
                    new Class<?>[]{SharedPreferences.class, SharedPreferences.Editor.class}, (proxy, method, args) -> {
                        switch (method.getName()) {
                            case "edit": return proxy;
                            case "getString": case "getBoolean": return values.getOrDefault(args[0], args[1]);
                            case "contains": return values.containsKey(args[0]);
                            case "putString": case "putBoolean": values.put((String) args[0], args[1]); return proxy;
                            case "apply": return null;
                            default: throw new UnsupportedOperationException(method.getName());
                        }
                    });
        }
    }
}
