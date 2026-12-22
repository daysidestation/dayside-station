package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/** The car's last good root and tabs on disk: what a car shows when the process cannot reach home. */
public class CarBrowseStoreTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private static BrowseAnswer.Entry tab(String id, String title) {
        return new BrowseAnswer.Entry(id, title, "", null, true, false);
    }

    private static BrowseAnswer.Entry item(String id, String title, String art) {
        return new BrowseAnswer.Entry(id, title, "Artist", art, true, true);
    }

    private static List<BrowseAnswer.Entry> root() {
        return Arrays.asList(tab("continue", "Continue"), tab("recent", "Recent"));
    }

    private File file() throws Exception {
        return new File(tmp.newFolder("files"), CarBrowseStore.FILE);
    }

    @Test public void theRootAndItsTabsSurviveANewProcess() throws Exception {
        File f = file();
        CarBrowseStore store = new CarBrowseStore(f);
        assertTrue(store.put(NodeItems.ROOT, root()));
        assertTrue(store.put("recent", Collections.singletonList(item("c:plex:1", "Album one", "https://home.example/art/1.jpg"))));

        CarBrowseStore again = new CarBrowseStore(f);
        assertEquals(2, again.get(NodeItems.ROOT).size());
        List<BrowseAnswer.Entry> recent = again.get("recent");
        assertEquals("c:plex:1", recent.get(0).id);
        assertEquals("Album one", recent.get(0).title);
        assertEquals("Artist", recent.get(0).subtitle);
        assertEquals("the artwork address is kept", "https://home.example/art/1.jpg", recent.get(0).artUrl);
        assertTrue(recent.get(0).browsable && recent.get(0).playable);
        assertNull("a level never saved is null", again.get("continue"));
    }

    @Test public void aTabIsSavedOnlyWhenTheSavedRootListsIt() throws Exception {
        CarBrowseStore store = new CarBrowseStore(file());
        List<BrowseAnswer.Entry> one = Collections.singletonList(item("c:plex:1", "Album", null));
        assertFalse("no root yet", store.put("recent", one));
        store.put(NodeItems.ROOT, root());
        assertFalse("deeper than a tab", store.put("c:plex:9", one));
        assertTrue(store.put("recent", one));
    }

    @Test public void aNewRootDropsTabsItNoLongerLists() throws Exception {
        File f = file();
        CarBrowseStore store = new CarBrowseStore(f);
        store.put(NodeItems.ROOT, root());
        store.put("recent", Collections.singletonList(item("c:plex:1", "Album", null)));
        store.put("continue", Collections.singletonList(item("c:plex:2", "Book", null)));
        store.put(NodeItems.ROOT, Collections.singletonList(tab("continue", "Continue")));
        CarBrowseStore again = new CarBrowseStore(f);
        assertNull(again.get("recent"));
        assertNotNull(again.get("continue"));
    }

    @Test public void anUnchangedLevelIsNotWrittenAgain() throws Exception {
        CarBrowseStore store = new CarBrowseStore(file());
        assertTrue(store.put(NodeItems.ROOT, root()));
        assertFalse(store.put(NodeItems.ROOT, root()));
    }

    @Test public void standInsAreNeverSaved() throws Exception {
        CarBrowseStore store = new CarBrowseStore(file());
        assertFalse("the starting entry", store.put(NodeItems.ROOT, BrowseAnswer.starting()));
        store.put(NodeItems.ROOT, root());
        assertFalse("empty", store.put("recent", Collections.<BrowseAnswer.Entry>emptyList()));
        // The payload's offline answer to a level: what is on this phone, led by the kept tab's header.
        List<BrowseAnswer.Entry> offline = Arrays.asList(
                new BrowseAnswer.Entry("kept", "Offline: showing what is on this phone", "Kept on this phone", null, true, false),
                item("c:plex:3", "Kept album", null));
        assertFalse("the payload's offline answer", store.put("recent", offline));
        assertFalse("a retry row", store.put("recent",
                Collections.singletonList(CarFallback.notice("recent", dev.daysidestation.dayside.shellkit.FailureWords.Cause.OFFLINE, false))));
        assertFalse("a retry level", store.put(CarFallback.retryId("recent"), Collections.singletonList(item("c:plex:1", "Album", null))));
        assertNull(store.get("recent"));
    }

    @Test public void theKeptTabIsNotSaved() throws Exception {
        CarBrowseStore store = new CarBrowseStore(file());
        store.put(NodeItems.ROOT, Arrays.asList(tab("recent", "Recent"), tab("kept", "On this phone")));
        assertFalse(store.put("kept", Collections.singletonList(item("c:plex:4", "Kept", null))));
    }

    @Test public void levelsEntriesAndTextAreBounded() throws Exception {
        File f = file();
        CarBrowseStore store = new CarBrowseStore(f);
        List<BrowseAnswer.Entry> many = new ArrayList<>();
        for (int i = 0; i < 20; i++) many.add(tab("c:plex:t" + i, "Tab " + i));
        store.put(NodeItems.ROOT, many);
        int saved = 0;
        for (int i = 0; i < 20; i++) {
            List<BrowseAnswer.Entry> level = new ArrayList<>();
            for (int j = 0; j < 200; j++) level.add(item("c:plex:" + i + "-" + j, "Item " + j, null));
            if (store.put("c:plex:t" + i, level)) saved++;
        }
        assertEquals("the root and seven tabs", CarBrowseStore.MAX_LEVELS - 1, saved);
        assertEquals(CarBrowseStore.MAX_LEVELS, store.size());
        assertEquals(CarBrowseStore.MAX_ENTRIES, store.get("c:plex:t0").size());
        assertTrue(f.length() <= CarBrowseStore.MAX_FILE_BYTES);

        StringBuilder longTitle = new StringBuilder();
        for (int i = 0; i < 500; i++) longTitle.append('x');
        StringBuilder longUrl = new StringBuilder("https://home.example/");
        for (int i = 0; i < 1000; i++) longUrl.append('a');
        store.put("c:plex:t0", Collections.singletonList(item("c:plex:long", longTitle.toString(), longUrl.toString())));
        BrowseAnswer.Entry clipped = new CarBrowseStore(f).get("c:plex:t0").get(0);
        assertEquals(CarBrowseStore.MAX_TEXT, clipped.title.length());
        assertNull("an address too long is left out", clipped.artUrl);
    }

    @Test public void onlyHttpsArtworkIsKept() throws Exception {
        File f = file();
        CarBrowseStore store = new CarBrowseStore(f);
        store.put(NodeItems.ROOT, root());
        store.put("recent", Collections.singletonList(item("c:plex:1", "Album", "http://home.example/art.jpg")));
        assertNull(new CarBrowseStore(f).get("recent").get(0).artUrl);
    }

    @Test public void aBrokenFileIsDroppedNotThrown() throws Exception {
        File f = file();
        Files.write(f.toPath(), "{not json".getBytes(StandardCharsets.UTF_8));
        CarBrowseStore store = new CarBrowseStore(f);
        assertNull(store.get(NodeItems.ROOT));
        assertFalse(f.exists());
        assertTrue("a good answer writes a new one", store.put(NodeItems.ROOT, root()));
        assertNotNull(new CarBrowseStore(f).get(NodeItems.ROOT));
    }

    @Test public void aFileTooLargeIsNotRead() throws Exception {
        File f = file();
        byte[] big = new byte[(int) CarBrowseStore.MAX_FILE_BYTES + 1];
        Arrays.fill(big, (byte) ' ');
        Files.write(f.toPath(), big);
        assertNull(new CarBrowseStore(f).get(NodeItems.ROOT));
    }

    @Test public void clearForgetsEverything() throws Exception {
        File f = file();
        CarBrowseStore store = new CarBrowseStore(f);
        store.put(NodeItems.ROOT, root());
        store.clear();
        assertNull(store.get(NodeItems.ROOT));
        assertFalse(f.exists());
    }
}
