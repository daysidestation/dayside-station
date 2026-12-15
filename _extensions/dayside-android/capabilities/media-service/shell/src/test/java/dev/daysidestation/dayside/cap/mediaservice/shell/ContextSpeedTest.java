package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.junit.Test;

/** The item's speed from home's settings layer (playback context plan, Task 15), with home faked. */
public class ContextSpeedTest {
    /** Runs what was queued only when told: the io thread and the main thread, one step at a time. */
    static final class Queue implements java.util.concurrent.Executor {
        final ArrayDeque<Runnable> jobs = new ArrayDeque<>();
        @Override public void execute(Runnable r) { jobs.add(r); }
        void drain() { while (!jobs.isEmpty()) jobs.poll().run(); }
    }

    static final class Home implements ContextSpeed.SettingsSource {
        /** Null is no answer (offline, a home without the route). */
        ContextSpeed.Answer answer;
        ContextSpeed.Saved saving = ContextSpeed.Saved.SAVED;
        final List<String> posts = new ArrayList<>();
        int asked;
        @Override public ContextSpeed.Answer resolve(ContextSpeed.Item item) { asked++; return answer; }
        @Override public ContextSpeed.Saved choose(ContextSpeed.Item item, String scope, float rate) {
            posts.add(item.contentId + " " + scope + " " + LongForm.speedLabel(rate));
            return saving;
        }
    }

    static final class MapCache implements ContextSpeed.Cache {
        final Map<String, Float> m = new HashMap<>();
        @Override public Float get(String key) { return m.get(key); }
        @Override public void put(String key, float rate) { m.put(key, rate); }
        @Override public void remove(String key) { m.remove(key); }
    }

    static final class Prefs implements ContextSpeed.Local {
        final Map<String, Float> m = new HashMap<>();
        final List<String> puts = new ArrayList<>();
        @Override public float get(String key, float fallback) { return m.getOrDefault(key, fallback); }
        @Override public void put(String key, float speed) { m.put(key, speed); puts.add(key + "=" + LongForm.speedLabel(speed)); }
        @Override public boolean has(String key) { return m.containsKey(key); }
        @Override public void remove(String key) { m.remove(key); }
    }

    /** The player: what it plays at, and every speed set on it. */
    static final class Player implements ContextSpeed.Speed {
        float now = 1f;
        final List<Float> sets = new ArrayList<>();
        @Override public float current() { return now; }
        @Override public void set(float rate) { now = rate; sets.add(rate); }
    }

    /** Delayed main-thread work, run only when the test says the quiet period is over. */
    static final class Later implements ContextSpeed.Delay {
        final List<Runnable> jobs = new ArrayList<>();
        final List<Long> delays = new ArrayList<>();
        @Override public void after(long ms, Runnable r) { delays.add(ms); jobs.add(r); }
        void elapse() { List<Runnable> due = new ArrayList<>(jobs); jobs.clear(); for (Runnable r : due) r.run(); }
    }

    final Home home = new Home();
    final MapCache cache = new MapCache();
    final Prefs prefs = new Prefs();
    final Player player = new Player();
    final Queue io = new Queue(), main = new Queue();
    final Later later = new Later();
    final ContextSpeed speed = new ContextSpeed(home, cache, prefs, player, io, main, later, new java.util.concurrent.atomic.AtomicBoolean());

    /** The listener moves the player to {@code s}, and Media3 tells the policy. */
    void choose(float s) { player.now = s; speed.onSpeedChanged(s); }

    static ContextSpeed.Item episode(String id) { return new ContextSpeed.Item(id, "", "album:a course", true, false); }

    static ContextSpeed.Answer answer(float rate, String source) { return new ContextSpeed.Answer(rate, source, "plex:500", "spoken"); }

    void settle() { io.drain(); main.drain(); later.elapse(); io.drain(); main.drain(); }

    /**
     * Resume on this phone from a screen that is off (ScreenOff): the screen had declined 2x and played at 1x. The
     * item plays here at the course's remembered 2x, and nothing is posted: the screen's 1x never replaces it.
     */
    @Test public void aResumedItemPlaysAtTheCoursesRateAndRecordsNoChoice() {
        ScreenOff.Place tv = new ScreenOff.Place("office-tv", "plex:501", "Episode 11", "", true, true, "", 986_000);
        home.answer = answer(2f, "remembered");
        speed.onItem(episode(tv.contentId));
        settle();
        assertEquals(2f, player.now, 0);
        assertTrue("no speed choice recorded: " + home.posts, home.posts.isEmpty());
        assertTrue(prefs.puts.isEmpty());
    }

    @Test public void aCachedRateAppliesAtOnceBeforeHomeAnswers() {
        cache.put("album:a course", 1.5f);
        speed.onItem(episode("plex:501"));
        assertEquals(1.5f, player.now, 0);
        assertEquals("home not asked yet", 0, home.asked);
    }

    @Test public void homesRateReplacesTheCachedOneAndIsCached() {
        cache.put("album:a course", 1.5f);
        home.answer = answer(2f, "remembered");
        speed.onItem(episode("plex:501"));
        settle();
        assertEquals(2f, player.now, 0);
        assertEquals(2f, cache.get("album:a course"), 0);
    }

    @Test public void anAnswerForAnItemNoLongerPlayingIsIgnored() {
        home.answer = answer(2f, "remembered");
        speed.onItem(episode("plex:501"));
        io.drain();                                   // home answered for 501...
        home.answer = null;
        speed.onItem(new ContextSpeed.Item("plex:900", "", "album:a record", false, false));
        main.drain();                                 // ...after 900 started
        assertEquals(1f, player.now, 0);
    }

    @Test public void homesAnswerDoesNotUndoASpeedChosenSinceTheItemStarted() {
        home.answer = answer(1.2f, "class");
        speed.onItem(episode("plex:501"));
        choose(1.7f);
        settle();
        assertEquals(1.7f, player.now, 0);
    }

    @Test public void aChosenSpeedIsPostedOnceAndItsEchoIsNotAnotherPost() {
        home.answer = answer(1.5f, "remembered");
        speed.onItem(episode("plex:501"));
        settle();
        speed.onSpeedChanged(1.5f);                   // the player telling of the policy's own change
        assertTrue(home.posts.isEmpty());
        choose(2f);
        speed.onSpeedChanged(2f);
        settle();
        assertEquals(java.util.Arrays.asList("plex:501 collection 2×"), home.posts);
        assertEquals(2f, cache.get("album:a course"), 0);
        assertTrue("home saved it: nothing kept on the phone", prefs.m.isEmpty());
    }

    @Test public void aTimelineChangeForTheSameItemDoesNotAskHomeAgain() {
        home.answer = answer(1.5f, "remembered");
        speed.onItem(episode("plex:501"));
        settle();
        speed.onItem(episode("plex:501"));
        settle();
        assertEquals(1, home.asked);
        assertEquals(1.5f, player.now, 0);
    }

    @Test public void aSpeedTheItemAlreadyPlaysAtIsStillThePolicysOwn() {
        player.now = 1.5f;                            // left at 1.5 by an earlier item
        cache.put("album:a course", 1.5f);
        speed.onItem(episode("plex:501"));
        speed.onSpeedChanged(1.5f);
        settle();
        assertTrue(home.posts.isEmpty());
    }

    // ── a home without the route (404) or no network: the phone as it was ────

    @Test public void withNoAnswerTheCachedRateStays() {
        cache.put("album:a course", 1.5f);
        home.answer = null;
        speed.onItem(episode("plex:501"));
        settle();
        assertEquals(1.5f, player.now, 0);
        assertEquals(java.util.Arrays.asList(1.5f), player.sets);
    }

    @Test public void withNoAnswerAndNothingCachedThePhonesOwnMemoryDecides() {
        home.answer = null;
        prefs.put("speed:album:a course", 1.3f);
        speed.onItem(episode("plex:501"));
        settle();
        assertEquals(1.3f, player.now, 0);
        prefs.put(LongForm.DEFAULT_KEY, 1.2f);
        speed.onItem(new ContextSpeed.Item("plex:700", "", "album:another course", true, false));
        settle();
        assertEquals("a long item starts at the long-form default, as before", 1.2f, player.now, 0);
        speed.onItem(new ContextSpeed.Item("plex:900", "", "album:a record", false, false));
        settle();
        assertEquals("music at 1x, as before", 1f, player.now, 0);
    }

    @Test public void aChoiceHomeDidNotTakeIsKeptOnThePhoneAsBefore() {
        home.answer = null;
        home.saving = ContextSpeed.Saved.NO_ANSWER;
        cache.put("album:a course", 1.5f);
        speed.onItem(episode("plex:501"));
        settle();
        choose(2f);
        settle();
        assertEquals(1, home.posts.size());
        assertEquals(2f, prefs.get("speed:album:a course", 0), 0);
        assertEquals(2f, prefs.get(LongForm.DEFAULT_KEY, 0), 0);
        assertNull("home's older rate no longer stands in for the choice", cache.get("album:a course"));
        speed.onItem(episode("plex:502"));
        settle();
        assertEquals("the next episode plays at the choice", 2f, player.now, 0);
    }

    @Test public void aVideoChoiceHomeDidNotTakeIsKeptForItsShowOnly() {
        home.saving = ContextSpeed.Saved.REFUSED;
        speed.onItem(new ContextSpeed.Item("plex:800", "", "video:album:a show", false, true));
        settle();
        choose(1.25f);
        settle();
        assertEquals(1.25f, prefs.get("speed:video:album:a show", 0), 0);
        assertFalse(prefs.has(LongForm.DEFAULT_KEY));
    }

    @Test public void theReplyOfAHomeWithoutTheRouteIsNoAnswer() {
        assertNull(ContextSpeed.Answer.parse("{\"ok\":false,\"error\":\"not_found\"}"));
        assertNull(ContextSpeed.Answer.parse("not json"));
        assertNull("an item home could not find", ContextSpeed.Answer.parse("{\"ok\":true,\"rate\":1,\"resolved\":false}"));
        assertEquals(ContextSpeed.Saved.NO_ANSWER, ContextSpeed.Saved.parse("{\"ok\":false,\"error\":\"not_found\"}"));
        ContextSpeed.Saved refused = ContextSpeed.Saved.parse("{\"ok\":true,\"saved\":false,\"reason\":\"no-person\"}");
        assertEquals(ContextSpeed.Saved.Kind.REFUSED, refused.kind);
        assertEquals("no-person", refused.reason);
        assertTrue(refused.noPerson());
        assertFalse(ContextSpeed.Saved.parse("{\"ok\":true,\"saved\":false,\"reason\":\"item-unresolved\"}").noPerson());
        assertEquals(ContextSpeed.Saved.SAVED, ContextSpeed.Saved.parse("{\"ok\":true,\"saved\":true}"));
        ContextSpeed.Answer a = ContextSpeed.Answer.parse("{\"ok\":true,\"rate\":1.5,\"rateSource\":\"class\",\"contentClass\":\"spoken\"}");
        assertEquals(1.5f, a.rate, 0);
        assertEquals("class", a.rateSource);
    }

    // ── a drag on the slider is one choice (I1) ─────────────────────────────

    @Test public void quickChangesAreOneChoiceCarryingTheLastValue() {
        home.answer = answer(1f, "class");
        speed.onItem(episode("plex:501"));
        io.drain(); main.drain();
        choose(1.05f);
        choose(1.1f);
        choose(1.15f);
        io.drain();
        assertTrue("nothing posted before the quiet period", home.posts.isEmpty());
        later.elapse();
        io.drain(); main.drain();
        assertEquals(java.util.Arrays.asList("plex:501 collection 1.15×"), home.posts);
        assertEquals(1.15f, cache.get("album:a course"), 0.001);
        assertTrue(later.delays.stream().allMatch(ms -> ms >= 800 && ms <= 1500));
    }

    @Test public void closingTheSheetPostsAtOnce() {
        speed.onItem(episode("plex:501"));
        settle();
        choose(1.5f);
        choose(1.6f);
        speed.settleChoice();
        io.drain();
        assertEquals(java.util.Arrays.asList("plex:501 collection 1.6×"), home.posts);
        later.elapse();
        io.drain();
        assertEquals("the quiet period after it posts nothing more", 1, home.posts.size());
    }

    @Test public void aChoiceStillPendingWhenTheItemChangesIsPostedForItsOwnItem() {
        speed.onItem(episode("plex:501"));
        settle();
        choose(1.5f);
        speed.onItem(episode("plex:502"));
        settle();
        assertEquals(java.util.Arrays.asList("plex:501 collection 1.5×"), home.posts);
    }

    @Test public void anOlderChoiceStillQueuedIsSkippedForTheNewer() {
        speed.onItem(episode("plex:501"));
        settle();
        choose(1.5f);
        later.elapse();                               // queued behind nothing yet, not run
        choose(2f);
        later.elapse();
        io.drain();
        assertEquals(java.util.Arrays.asList("plex:501 collection 2×"), home.posts);
    }

    @Test public void withNoAnswerOnlyTheFinalValueIsKeptLocally() {
        home.answer = null;
        home.saving = ContextSpeed.Saved.NO_ANSWER;
        speed.onItem(episode("plex:501"));
        settle();
        prefs.puts.clear();
        choose(1.25f);
        choose(1.3f);
        choose(1.35f);
        settle();
        assertEquals(1, home.posts.size());
        assertEquals(1.35f, prefs.get("speed:album:a course", 0), 0.001);
        assertEquals(java.util.Collections.singletonList("speed:album:a course=1.35×"),
                prefs.puts.stream().filter(k -> k.startsWith("speed:")).collect(java.util.stream.Collectors.toList()));
    }

    // ── a late answer or the migration does not undo a fresh choice (I3) ────

    @Test public void aLateAnswerDoesNotOverwriteTheCacheAfterAChoice() {
        home.answer = answer(1.2f, "class");
        speed.onItem(episode("plex:501"));
        choose(1.8f);                                 // before home's answer is in
        speed.settleChoice();
        io.drain(); main.drain();
        assertEquals(1.8f, player.now, 0);
        assertEquals("the choice, not home's older answer", 1.8f, cache.get("album:a course"), 0.001);
    }

    @Test public void aLateAnswerForAnItemNoLongerPlayingIsNotCached() {
        home.answer = answer(2f, "remembered");
        speed.onItem(episode("plex:501"));
        speed.onItem(new ContextSpeed.Item("plex:900", "", "album:a record", false, false));
        io.drain(); main.drain();
        assertNull(cache.get("album:a course"));
        assertEquals("the item playing is cached", 2f, cache.get("album:a record"), 0);
    }

    @Test public void resolveAndRecordRunInOrderOnOneExecutor() {
        home.answer = answer(1.2f, "class");
        speed.onItem(episode("plex:501"));
        choose(1.8f);
        speed.settleChoice();
        assertEquals("the resolve and the choice wait on the same queue", 2, io.jobs.size());
        main.jobs.clear();
        io.drain(); main.drain();
        assertEquals(1, home.asked);
        assertEquals(1, home.posts.size());
    }

    @Test public void theMigrationDoesNotPostOverAChoiceMadeDuringTheItem() {
        prefs.put("speed:album:a course", 1.5f);
        home.answer = answer(1f, "class");
        speed.onItem(episode("plex:501"));
        assertEquals(1.5f, player.now, 0);
        choose(2f);                                   // the listener chose before home answered
        speed.settleChoice();
        io.drain(); main.drain();
        assertEquals(java.util.Arrays.asList("plex:501 collection 2×"), home.posts);
        assertEquals(2f, player.now, 0);
    }

    // ── music at 1x, a stale callback is not a choice (M1, M2) ──────────────

    @Test public void musicIsPutBackAndNotPosted() {
        speed.onItem(new ContextSpeed.Item("plex:900", "", "album:a record", false, false));
        settle();
        choose(1.5f);
        settle();
        assertEquals(1f, player.now, 0);
        assertTrue(home.posts.isEmpty());
        assertTrue(prefs.m.isEmpty());
    }

    @Test public void aStaleCallbackIsNotAChoice() {
        speed.onItem(episode("plex:501"));
        settle();
        player.now = 1.4f;                            // the player has moved on...
        speed.onSpeedChanged(1.2f);                   // ...and Media3 tells of an older value
        settle();
        assertTrue(home.posts.isEmpty());
    }
}
