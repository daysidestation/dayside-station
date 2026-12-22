package dev.daysidestation.dayside.cap.mediaservice.shell;

import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Random;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/** The saved queue (spec §7): regions, label, order, shuffle, repeat and place survive a restart. */
public class QueueStateTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private static final QueueState.Codec<String> CODEC = new QueueState.Codec<String>() {
        @Override public JSONObject write(String item) throws Exception { return new JSONObject().put("id", item); }
        @Override public String read(JSONObject o) { return o == null || o.optString("id").isEmpty() ? null : o.optString("id"); }
    };

    private static QueueModel<String> model(QueueModelTest.Player p) {
        QueueModel<String> q = new QueueModel<>(s -> s, s -> s.startsWith("book"), s -> false, new Random(3));
        q.attach(p);
        return q;
    }

    @Test public void everythingComesBackPausedAtItsPlace() throws Exception {
        QueueModelTest.Player p = new QueueModelTest.Player();
        QueueModel<String> q = model(p);
        List<String> album = Arrays.asList("a1", "a2", "a3", "a4");
        q.replace(new ArrayList<>(album), 0, -1, 0, "Snakes & Arrows", "c:album", null, false);
        q.add(Arrays.asList("X"), true, "");
        q.add(Arrays.asList("s1", "s2"), false, "Signals");
        p.current = 1;
        q.onTransition(1);                      // X plays
        q.setShuffle(true);
        q.setRepeat(QueueModel.Repeat.ALL);
        JSONObject saved = new JSONObject(QueueState.encode(q, 93_000, CODEC).toString());

        QueueModelTest.Player p2 = new QueueModelTest.Player();
        QueueModel<String> back = model(p2);
        int n = QueueState.apply(back, saved, CODEC);
        assertEquals(q.size(), n);
        assertEquals(q.items(), p2.items);
        assertEquals(1, p2.current);
        assertEquals(93_000, p2.position);
        assertEquals("Snakes & Arrows", back.label());
        assertTrue(back.shuffled());
        assertEquals(QueueModel.Repeat.ALL, back.repeat());
        assertEquals(2, back.count(QueueModel.Region.QUEUED));
        assertEquals("Signals", back.at(2).groupLabel);
        assertEquals(album, back.sourceAll());
        // Shuffle off restores the source's order after a restart too.
        back.setShuffle(false);
        assertEquals(Arrays.asList("a2", "a3", "a4"), back.items().subList(4, 7));
    }

    @Test public void aDamagedSaveIsIgnored() throws Exception {
        QueueModel<String> back = model(new QueueModelTest.Player());
        assertEquals(0, QueueState.apply(back, new JSONObject().put("v", 99), CODEC));
        assertEquals(0, QueueState.apply(back, null, CODEC));
        assertEquals(0, back.size());
    }

    @Test public void aVideoSeasonKeepsItsRowsThroughARestart() throws Exception {
        QueueModelTest.Player p = new QueueModelTest.Player();
        QueueModel<String> q = new QueueModel<>(x -> x, x -> false, x -> x.startsWith("film"), new Random(3));
        q.attach(p);
        q.replace(new ArrayList<>(Arrays.asList("film1", "film2", "film3")), 0, -1, 0, "Season", "c:s", null, false);
        JSONObject saved = new JSONObject(QueueState.encode(q, 5_000, CODEC).toString());
        QueueModel<String> back = new QueueModel<>(x -> x, x -> false, x -> x.startsWith("film"), new Random(3));
        back.attach(new QueueModelTest.Player());
        assertEquals(3, QueueState.apply(back, saved, CODEC));
        assertEquals("video", back.kind());
        assertTrue(back.sourceLong());
        assertTrue(!back.sourceBook());
        assertEquals(2, back.count(QueueModel.Region.SOURCE));
    }

    private static JSONObject saved(QueueModel<String> q, long positionMs) throws Exception { return QueueState.encode(q, positionMs, CODEC); }

    private File file() { return new File(new File(tmp.getRoot(), "queue"), "state.json"); }

    /** The saves run on a pool of two: one that was taken earlier and runs later is dropped. */
    @Test public void anOlderSaveNeverReplacesANewerOne() throws Exception {
        QueueModel<String> q = model(new QueueModelTest.Player());
        q.replace(new ArrayList<>(Arrays.asList("a1", "a2")), 0, -1, 0, "Album", "c:album", null, false);
        File file = file();
        Runnable first = QueueState.saveTask(file, saved(q, 1_000)), second = QueueState.saveTask(file, saved(q, 2_000));
        second.run();
        first.run();
        assertEquals(2_000, QueueState.read(file).getLong("pos"));
        QueueState.saveTask(file, saved(q, 3_000)).run();
        assertEquals("a later save is still written", 3_000, QueueState.read(file).getLong("pos"));
    }

    /** Stop and clear saves the empty queue: a save from before it, finishing after it, brings nothing back. */
    @Test public void aLateSaveNeverBringsBackAClearedQueue() throws Exception {
        QueueModel<String> q = model(new QueueModelTest.Player());
        q.replace(new ArrayList<>(Arrays.asList("a1", "a2")), 0, -1, 0, "Album", "c:album", null, false);
        File file = file();
        Runnable before = QueueState.saveTask(file, saved(q, 1_000));
        Runnable cleared = QueueState.saveTask(file, saved(model(new QueueModelTest.Player()), 0));
        cleared.run();
        before.run();
        assertEquals(0, QueueState.apply(model(new QueueModelTest.Player()), QueueState.read(file), CODEC));
    }

    /** The order is each file's own: another household's queue is another file. */
    @Test public void aNewerSaveOfAnotherFileDropsNothing() throws Exception {
        File one = file(), other = new File(tmp.getRoot(), "other/state.json");
        Runnable first = QueueState.saveTask(one, new JSONObject().put("pos", 1));
        QueueState.saveTask(other, new JSONObject().put("pos", 2)).run();
        first.run();
        assertEquals(1, QueueState.read(one).getInt("pos"));
        assertEquals(2, QueueState.read(other).getInt("pos"));
    }

    /** Overlapping writers never share the temp file: the last save taken is on disk, whole, with nothing left beside it. */
    @Test public void overlappingSavesEndAtTheLastOneTaken() throws Exception {
        File file = file();
        ExecutorService io = Executors.newFixedThreadPool(2);
        for (int i = 1; i <= 200; i++) io.execute(QueueState.saveTask(file, new JSONObject().put("pos", i).put("label", new String(new char[20_000 - i * 50]).replace('\0', 'x'))));
        io.shutdown();
        assertTrue(io.awaitTermination(30, TimeUnit.SECONDS));
        assertEquals(200, QueueState.read(file).getInt("pos"));
        assertArrayEquals(new String[] { "state.json" }, file.getParentFile().list());
    }
}
