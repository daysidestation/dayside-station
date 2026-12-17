package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.util.List;

/** Keep on this phone: kept collections, the offline answer, and progress that waits for a network. */
public class KeepOfflineTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private static JSONArray tracks(String... ids) throws Exception {
        JSONArray a = new JSONArray();
        for (String id : ids) a.put(new JSONObject().put("id", id).put("url", "https://home.example/api/v1/stream/plex:" + id.substring(5))
                .put("title", "T " + id).put("durationMs", 600_000));
        return a;
    }

    @Test public void rotationKeepsMediaAndReassignmentInvalidatesWorkersInPlace() throws Exception {
        Class<?> api = dev.daysidestation.dayside.api.MediaPartition.class;
        java.net.URL source = api.getProtectionDomain().getCodeSource().getLocation();
        try (java.net.URLClassLoader process = new java.net.URLClassLoader(new java.net.URL[]{source}, null)) {
            Class<?> partition = process.loadClass(api.getName());
            java.lang.reflect.Method pin = partition.getMethod("pinPhone", String.class, long.class);
            java.lang.reflect.Method files = partition.getMethod("files", java.io.File.class);
            java.util.concurrent.atomic.AtomicInteger changes = new java.util.concurrent.atomic.AtomicInteger();
            partition.getMethod("onChange", Runnable.class).invoke(null, (Runnable) changes::incrementAndGet);
            assertEquals(true, pin.invoke(null, "a".repeat(64), Long.MAX_VALUE));
            Object original = files.invoke(null, tmp.getRoot());
            java.lang.reflect.Method dispatch = partition.getMethod("dispatch", long.class, Runnable.class);
            java.lang.reflect.Method generation = partition.getMethod("generation");
            Object previous = generation.invoke(null);
            java.util.concurrent.atomic.AtomicInteger commands = new java.util.concurrent.atomic.AtomicInteger();
            Runnable add = commands::incrementAndGet;
            assertEquals(false, pin.invoke(null, "a".repeat(64), Long.MAX_VALUE));
            assertEquals(1, changes.get());
            assertEquals(true, dispatch.invoke(null, previous, add));
            assertEquals(original, files.invoke(null, tmp.getRoot()));
            assertEquals(true, pin.invoke(null, "b".repeat(64), Long.MAX_VALUE));
            assertEquals(2, changes.get());
            assertEquals(false, dispatch.invoke(null, previous, add));
            assertEquals(true, dispatch.invoke(null, generation.invoke(null), add));
            assertEquals(2, commands.get());
            assertTrue(!original.equals(files.invoke(null, tmp.getRoot())));
            assertEquals(false, partition.getMethod("matches", String.class).invoke(null, "a".repeat(64)));
            assertEquals(true, pin.invoke(null, "", 0L));
            assertEquals(false, partition.getMethod("active").invoke(null));
            assertEquals(false, dispatch.invoke(null, generation.invoke(null), add));
            assertTrue(partition.getMethod("suffix").invoke(null).toString().matches("_[a-zA-Z0-9_]+"));
        }
    }

    // Isolate static shell state from unrelated JVM tests.
    private java.io.File pairedFiles(String binding) throws Exception {
        Class<?> api = dev.daysidestation.dayside.api.MediaPartition.class;
        java.net.URL source = api.getProtectionDomain().getCodeSource().getLocation();
        try (java.net.URLClassLoader process = new java.net.URLClassLoader(new java.net.URL[]{source}, null)) {
            Class<?> partition = process.loadClass(api.getName());
            partition.getMethod("pinPhone", String.class, long.class).invoke(null, binding, Long.MAX_VALUE);
            assertEquals(binding != null, partition.getMethod("active").invoke(null));
            return (java.io.File) partition.getMethod("files", java.io.File.class).invoke(null, tmp.getRoot());
        }
    }

    @Test public void aSwitchIsolatesBooksResumeAndPendingSync() throws Exception {
        String first = "a".repeat(64);
        java.io.File home = pairedFiles(first);
        KeptCollections books = new KeptCollections(new java.io.File(home, "kept"));
        books.save("plex:10", "A book", null, tracks("plex:11"), 1, "book");
        PendingProgress positions = new PendingProgress(new java.io.File(home, "positions.json"));
        JSONObject report = new JSONObject().put("assetId", "plex:11").put("seconds", 404).put("observedAt", 1);
        positions.keep(report);
        new PendingProgress(new java.io.File(home, "pending-progress.json")).keep(report);
        assertEquals(404000, Offline.resolve("c:plex:10", books, positions).startPositionMs);
        for (java.io.File other : List.of(pairedFiles("b".repeat(64)), pairedFiles(null))) {
            KeptCollections switched = new KeptCollections(new java.io.File(other, "kept"));
            PendingProgress progress = new PendingProgress(new java.io.File(other, "positions.json"));
            assertNull(Offline.resolve("c:plex:10", switched, progress));
            switched.save("plex:10", "Another book", null, tracks("plex:11"), 1, "book");
            assertEquals(0, Offline.resolve("c:plex:10", switched, progress).startPositionMs);
            assertEquals(0, OfflineContinue.rows(switched.list(), progress::get, id -> true, 5).length());
            assertTrue(new PendingProgress(new java.io.File(other, "pending-progress.json")).waiting().isEmpty());
        }
        assertEquals(home, pairedFiles(first));
    }

    @Test public void keptCollectionsAnswerByCollectionOrByTrack() throws Exception {
        KeptCollections kept = new KeptCollections(tmp.newFolder("kept"));
        kept.save("plex:10", "A book", null, tracks("plex:11", "plex:12", "plex:13"), 1);
        kept.save("plex:20", "An album", "https://x/a.jpg", tracks("plex:21", "plex:12"), 2);
        assertEquals("plex:20", kept.list().get(0).getString("contentId"));
        assertEquals("plex:10", kept.holding("plex:13").getString("contentId"));
        assertNull(kept.holding("plex:99"));
        // Removing a collection frees only the tracks no other kept collection holds.
        List<String> orphaned = kept.remove("plex:10", 5);
        assertEquals(List.of("plex:11", "plex:13"), orphaned);
        assertEquals(1, kept.list().size());
    }

    @Test public void offlineAPlayOfAKeptTrackContinuesTheCollectionFromThere() throws Exception {
        KeptCollections kept = new KeptCollections(tmp.newFolder("kept"));
        PendingProgress positions = new PendingProgress(new java.io.File(tmp.newFolder("p"), "positions.json"));
        kept.save("plex:10", "A book", null, tracks("plex:11", "plex:12", "plex:13"), 1);
        positions.keep(new JSONObject().put("assetId", "plex:12").put("seconds", 404));
        Resolver.Resolved r = Offline.resolve("p:plex:12", kept, positions);
        assertEquals(3, r.tracks.size());
        assertEquals(1, r.startIndex);
        assertEquals("resumes where this phone last was", 404_000, r.startPositionMs);
        // The whole book resumes where it was last heard (audit 2): not chapter 1.
        Resolver.Resolved whole = Offline.resolve("c:plex:10", kept, positions);
        assertEquals(1, whole.startIndex);
        assertEquals(404_000, whole.startPositionMs);
        // The newest heard wins, whatever the order of the parts.
        positions.keep(new JSONObject().put("assetId", "plex:11").put("seconds", 50).put("observedAt", 10));
        positions.keep(new JSONObject().put("assetId", "plex:13").put("seconds", 70).put("observedAt", 20));
        assertEquals(2, Offline.resolve("c:plex:10", kept, positions).startIndex);
        assertNull("nothing kept answers a stranger", Offline.resolve("p:plex:99", kept, positions));
        // A leaf that names the collection itself (a link's media/play?id=<book>) plays as the
        // collection: where it was last heard, not its first track from the top.
        Resolver.Resolved byOwnId = Offline.resolve("p:plex:10", kept, positions);
        assertEquals(2, byOwnId.startIndex);
        assertEquals(70_000, byOwnId.startPositionMs);
    }

    /** Readalong spec 5.9: a kept item steps back by the time since the phone heard it, when the place is the phone's own. */
    @Test public void offlineThePhonesOwnPlaceSaysWhenItWasHeard() throws Exception {
        KeptCollections kept = new KeptCollections(tmp.newFolder("kept"));
        PendingProgress positions = new PendingProgress(new java.io.File(tmp.newFolder("p"), "positions.json"));
        kept.save("plex:10", "A book", null, tracks("plex:11", "plex:12", "plex:13"), 1);
        positions.keep(new JSONObject().put("assetId", "plex:12").put("seconds", 404).put("observedAt", 1_700_000_000_000L));
        Resolver.Resolved r = Offline.resolve("p:plex:12", kept, positions);
        assertEquals(404_000, r.startPositionMs);
        assertEquals(1_700_000_000_000L, r.tracks.get(1).lastPlayedAtMs);
        assertEquals("only the start track", 0, r.tracks.get(0).lastPlayedAtMs);
        // Home's place kept for the next play: its time is not the phone's to give.
        positions.keep(new JSONObject().put("assetId", "plex:12").put("seconds", 404).put("observedAt", 1_700_000_000_000L).put("fromHome", true));
        assertEquals(0, Offline.resolve("p:plex:12", kept, positions).tracks.get(1).lastPlayedAtMs);
        // A finished part: the next one from its start, no time.
        positions.keep(new JSONObject().put("assetId", "plex:12").put("seconds", 600).put("observedAt", 1_700_000_000_000L));
        Resolver.Resolved next = Offline.resolve("c:plex:10", kept, positions);
        assertEquals(0, next.startPositionMs);
        assertEquals(0, next.tracks.get(next.startIndex).lastPlayedAtMs);
    }

    @Test public void progressWaitsNewestFirstPerItem() throws Exception {
        PendingProgress pending = new PendingProgress(new java.io.File(tmp.newFolder("q"), "pending.json"));
        pending.keep(new JSONObject().put("assetId", "plex:12").put("seconds", 100));
        pending.keep(new JSONObject().put("assetId", "plex:12").put("seconds", 160));
        pending.keep(new JSONObject().put("assetId", "plex:13").put("seconds", 5));
        assertEquals(2, pending.waiting().size());
        long at12 = 0;
        for (JSONObject b : pending.waiting()) if ("plex:12".equals(b.getString("assetId"))) at12 = b.getLong("seconds");
        assertEquals(160, at12);
        pending.sent("plex:12");
        assertEquals(1, pending.waiting().size());
        assertTrue(pending.waiting().get(0).getString("assetId").equals("plex:13"));
    }

    @Test public void anAutomaticKeepKeepsItsScopeThroughARefreshAndAManualKeepEndsIt() throws Exception {
        KeptCollections kept = new KeptCollections(tmp.newFolder("kept"));
        kept.save("plex:30", "A course", null, tracks("plex:32", "plex:33", "plex:34"), 1, "album",
                java.util.Arrays.asList("plex:32", "plex:33", "plex:34"));
        JSONObject k = kept.get("plex:30");
        assertTrue(KeptCollections.auto(k));
        assertEquals(java.util.Arrays.asList("plex:32", "plex:33", "plex:34"), KeptCollections.only(k));
        // A re-sync stays automatic, to the same lectures.
        kept.refreshIfKept("plex:30", "A course", null, tracks("plex:32", "plex:33", "plex:34"), 5, "album");
        assertTrue(KeptCollections.auto(kept.get("plex:30")));
        assertEquals(3, KeptCollections.only(kept.get("plex:30")).size());
        // Restored from the shell's mirror: still automatic.
        org.json.JSONArray mirror = new org.json.JSONArray().put(kept.get("plex:30"));
        kept.remove("plex:30", 6);
        kept.save("plex:30", "A course", null, tracks("plex:32"), 7, "album", java.util.Collections.emptyList());
        assertTrue("the whole collection kept automatically has no scope", KeptCollections.only(kept.get("plex:30")).isEmpty());
        // Keep by hand: a manual keep, never removed by the automatic rules.
        kept.save("plex:30", "A course", null, tracks("plex:31", "plex:32", "plex:33", "plex:34"), 8, "album");
        assertTrue(!KeptCollections.auto(kept.get("plex:30")));
        KeptCollections other = new KeptCollections(tmp.newFolder("kept2"));
        assertEquals(1, other.restore(mirror));
        assertTrue(KeptCollections.auto(other.get("plex:30")));
    }

    @Test public void anAutomaticKeepHoldsOnlyItsPartsInPlayOrder() throws Exception {
        java.util.List<Track> all = new java.util.ArrayList<>();
        for (String id : new String[] { "plex:41", "plex:42", "plex:43", "plex:44" }) {
            all.add(new Track(id, "https://home.example/s/" + id, "T", "", "Course", null, "talks", 1_800_000));
        }
        java.util.List<Track> got = MediaServiceCapability.scoped(all, java.util.Arrays.asList("plex:43", "plex:42"));
        assertEquals(2, got.size());
        assertEquals("plex:42", got.get(0).id);
        assertEquals("plex:43", got.get(1).id);
    }
}
