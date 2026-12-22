package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.junit.Test;

/** The quality an item plays at, from home's settings layer (playback context plan 2, Task 14), with home faked. */
public class ContextQualityTest {
    static final class Home implements ContextQuality.SettingsSource {
        /** Null is no answer (offline, a home without the route, 404). */
        ContextQuality.Answer answer;
        ContextSpeed.Saved saving = ContextSpeed.Saved.SAVED;
        final List<String> posts = new ArrayList<>();
        int asked;
        @Override public ContextQuality.Answer resolve(ContextSpeed.Item item) { asked++; return answer; }
        @Override public ContextSpeed.Saved choose(ContextSpeed.Item item, String scope, String quality) {
            posts.add(item.contentId + " " + scope + " " + quality);
            return saving;
        }
    }

    static final class MapCache implements ContextQuality.Cache {
        final Map<String, String> m = new HashMap<>();
        @Override public String get(String key) { return m.get(key); }
        @Override public void put(String key, String quality) { m.put(key, quality); }
        @Override public void remove(String key) { m.remove(key); }
    }

    /** The player: the quality tag of the item playing, its position, and every swap. */
    static final class Player implements ContextQuality.Swap, ContextQuality.Playing {
        String quality = "auto";
        long position = 0;
        final List<String> swaps = new ArrayList<>();
        @Override public void to(String q, long atMs) { quality = q; swaps.add(q + "@" + atMs); }
        @Override public String quality() { return quality; }
        @Override public long positionMs() { return position; }
    }

    final Home home = new Home();
    final MapCache cache = new MapCache();
    final Player player = new Player();
    final ContextSpeedTest.Queue io = new ContextSpeedTest.Queue(), main = new ContextSpeedTest.Queue();
    final ContextQuality quality = new ContextQuality(home, cache, player, player, io, main);

    static ContextSpeed.Item lecture(String id) { return new ContextSpeed.Item(id, "", "video:album:a course", true, true); }

    static ContextQuality.Answer answer(String q) {
        return new ContextQuality.Answer(q, "collection", "down", Arrays.asList("1080", "720", "480", "360", "240", "audio"));
    }

    void settle() { io.drain(); main.drain(); }

    @Test public void aCachedQualityAppliesBeforeHomeAnswers_thenHomesAnswerReplacesIt() {
        cache.put("video:album:a course", "480");
        home.answer = answer("240");
        quality.onItem(lecture("e1"));
        assertEquals("480", quality.decided());
        assertEquals(Arrays.asList("480@0"), player.swaps);
        settle();
        assertEquals("240", quality.decided());
        assertEquals(Arrays.asList("480@0", "240@0"), player.swaps);
        assertEquals("240", cache.get("video:album:a course"));
        assertEquals("240", quality.answer().quality);
    }

    @Test public void aStaleAnswerIsIgnored() {
        home.answer = answer("240");
        quality.onItem(lecture("e1"));
        io.drain(); // home answers for e1...
        home.answer = answer("720");
        quality.onItem(new ContextSpeed.Item("e2", "", "video:album:another course", true, true)); // ...but e2 is playing when it lands
        main.drain();
        assertNotEquals("240", quality.decided());
        settle();
        assertEquals("720", quality.decided());
        assertFalse(player.swaps.contains("240@0"));
    }

    @Test public void autoWithTheAnswerUrlAlreadyPlayingDoesNotSwap() {
        home.answer = answer("auto");
        quality.onItem(lecture("e1"));
        settle();
        assertEquals("auto", quality.decided());
        assertTrue(player.swaps.isEmpty());
    }

    @Test public void theSameItemAgainAsksNothing() {
        home.answer = answer("720");
        quality.onItem(lecture("e1"));
        settle();
        quality.onItem(lecture("e1"));
        settle();
        assertEquals(1, home.asked);
    }

    @Test public void aPickSwapsAtThePositionAndPostsOneChoice() {
        home.answer = answer("720");
        quality.onItem(lecture("e1"));
        player.position = 61_000;
        quality.pick("240p");
        assertEquals("240", quality.decided());
        assertEquals("240@61000", player.swaps.get(player.swaps.size() - 1));
        settle();
        assertEquals(Arrays.asList("e1 collection 240"), home.posts);
        // Home's answer for the same generation did not undo the pick.
        assertEquals("240", quality.decided());
        assertEquals("240", player.quality);
        assertEquals("240", cache.get("video:album:a course"));
    }

    @Test public void audioIsAPickLikeAnyOther() {
        quality.onItem(lecture("e1"));
        player.position = 5000;
        quality.pick("audio");
        settle();
        assertEquals("audio@5000", player.swaps.get(player.swaps.size() - 1));
        assertEquals(Arrays.asList("e1 collection audio"), home.posts);
    }

    @Test public void anUnknownPickIsIgnored() {
        quality.onItem(lecture("e1"));
        quality.pick("4k");
        settle();
        assertTrue(home.posts.isEmpty());
        assertTrue(player.swaps.isEmpty());
    }

    @Test public void anAutomaticStepNeverPosts() {
        home.answer = answer("720");
        quality.onItem(lecture("e1"));
        settle();
        player.position = 90_000;
        quality.autoStep("480");
        settle();
        assertTrue(home.posts.isEmpty());
        assertEquals("480@90000", player.swaps.get(player.swaps.size() - 1));
        // Never remembered: the collection's cached quality is still home's.
        assertEquals("720", cache.get("video:album:a course"));
        // The item's resolved quality is still home's (Phase C steps toward it).
        assertEquals("720", quality.decided());
        assertEquals("480", quality.playing());
    }

    @Test public void homesLateAnswerDoesNotUndoAnAutomaticStep() {
        home.answer = answer("720");
        quality.onItem(lecture("e1"));
        quality.autoStep("480");
        settle();
        assertEquals("480", player.quality);
        assertEquals("720", quality.answer().quality);
    }

    @Test public void homeOffline_theCachedValue_elseAuto() {
        home.answer = null;
        cache.put("video:album:a course", "360");
        quality.onItem(lecture("e1"));
        settle();
        assertEquals("360", quality.decided());
        quality.onItem(new ContextSpeed.Item("x", "", "video:album:other", true, true));
        settle();
        assertEquals("auto", quality.decided());
        assertNull(quality.answer());
    }

    @Test public void theNextItemIsPreparedFromTheCache() {
        cache.put("video:album:a course", "480");
        assertEquals("480", quality.cachedFor(lecture("e2")));
        assertEquals("auto", quality.cachedFor(new ContextSpeed.Item("x", "", "", true, true)));
    }

    @Test public void aRefusedOrUnansweredPickStaysOnThisPhone() {
        home.saving = ContextSpeed.Saved.NO_ANSWER;
        quality.onItem(lecture("e1"));
        quality.pick("480");
        settle();
        assertEquals("480", cache.get("video:album:a course"));
    }

    @Test public void qualityIds() {
        assertEquals("240", ContextQuality.qualityId("240p"));
        assertEquals("audio", ContextQuality.qualityId("AUDIO"));
        assertEquals("auto", ContextQuality.qualityId("auto"));
        assertNull(ContextQuality.qualityId("4k"));
        assertNull(ContextQuality.qualityId(null));
    }

    @Test public void thePayloadsReplyIsReadIntoAnAnswer() {
        ContextQuality.Answer a = ContextQuality.Answer.parse("{\"ok\":true,\"rate\":1,\"quality\":\"720\",\"qualitySource\":\"ceiling\","
                + "\"capped\":true,\"resolved\":true,\"autoAdjust\":\"both\",\"options\":[\"auto\",\"1080\",\"720\",\"480\",\"audio\"],"
                + "\"formats\":{\"720\":\"dash\"},\"best\":\"1080\"}");
        assertEquals("720", a.quality);
        assertEquals("ceiling", a.source);
        assertEquals("both", a.autoAdjust);
        assertTrue(a.capped);
        assertEquals("1080", a.best);
        assertEquals("dash", a.formats.get("720"));
        assertEquals(Arrays.asList("auto", "1080", "720", "480", "audio"), a.options);
        assertTrue(a.choosable());
    }

    @Test public void noAnswer_anUnfoundItem_andNoBestFallBack() {
        assertNull(ContextQuality.Answer.parse("{\"ok\":false}"));
        assertNull(ContextQuality.Answer.parse("{\"ok\":true,\"resolved\":false,\"quality\":\"auto\"}"));
        assertNull(ContextQuality.Answer.parse("not json"));
        ContextQuality.Answer a = ContextQuality.Answer.parse("{\"ok\":true,\"quality\":\"auto\",\"options\":[\"auto\",\"480\",\"240\"]}");
        assertEquals("480", a.best);
        assertEquals("down", a.autoAdjust);
        assertFalse(ContextQuality.Answer.parse("{\"ok\":true,\"quality\":\"auto\",\"options\":[\"auto\"]}").choosable());
    }

    /** YouTube's /play today: options [auto] alone. One option is no choice, whatever "best" says: no slot, no empty sheet. */
    @Test public void autoAloneIsNoChoiceEvenWithABest() {
        assertFalse(ContextQuality.Answer.parse("{\"ok\":true,\"quality\":\"auto\",\"options\":[\"auto\"],\"best\":\"1080\"}").choosable());
        assertTrue("real rungs: a choice", ContextQuality.Answer.parse("{\"ok\":true,\"quality\":\"auto\",\"options\":[\"auto\",\"720\"]}").choosable());
    }

    @Test public void anAutomaticStepPostsNothing_isSteppedDown_andKeepRestoresTheResolvedQuality() {
        home.answer = answer("720");
        quality.onItem(lecture("e1"));
        settle();
        player.position = 60_000;
        quality.autoStep("480", "down", 1000, "720");
        assertTrue(quality.steppedDown());
        assertEquals(Arrays.asList(1000L), quality.stepsAt());
        assertEquals("720", quality.keepLabelQuality());
        quality.keep();
        settle();
        assertTrue(home.posts.isEmpty());
        assertEquals("720", player.quality);
        assertFalse(quality.steppedDown());
        assertEquals("off", quality.autoAdjust());
        // Further automatic steps for this item are ignored.
        quality.autoStep("480", "down", 2000, "720");
        assertEquals("720", player.quality);
        // The next item adjusts again.
        quality.onItem(new ContextSpeed.Item("e2", "", "video:album:a course", true, true));
        settle();
        assertEquals("down", quality.autoAdjust());
    }

    @Test public void aStepBackUpToTheItemsQualityEndsTheStep_andAPickForgetsSteps() {
        home.answer = answer("720");
        quality.onItem(lecture("e1"));
        settle();
        quality.autoStep("480", "down", 1000, "720");
        quality.autoStep("720", "up", 200_000, "480");
        assertFalse(quality.steppedDown());
        assertEquals(Arrays.asList(1000L, 200_000L), quality.stepsAt());
        quality.autoStep("480", "down", 300_000, "720");
        quality.pick("360");
        assertFalse(quality.steppedDown());
        assertTrue(quality.stepsAt().isEmpty());
    }

    @Test public void keepFromAutoNamesTheRungPlayedBeforeTheStep() {
        home.answer = answer("auto");
        quality.onItem(lecture("e1"));
        settle();
        quality.autoStep("720", "down", 1, "1080"); // the frame measured 1080 under auto
        assertTrue(quality.steppedDown());
        assertEquals("1080", quality.keepLabelQuality());
    }
}
