package dev.daysidestation.dayside.cap.widgets.shell;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.shellkit.DrivingRadioSettings.Staple;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import org.junit.Test;

public class PlayNowTest {
    private static final List<Staple> MINE = Arrays.asList(
            new Staple("a", "Alpha", ""), new Staple("b", "Bravo", ""), new Staple("c", "Charlie", ""));

    @Test public void todaysRuleIsThePickAndComesFirst() {
        String pick = PlayNow.pick(MINE, Arrays.asList("c", "a"));
        assertEquals("c", pick);
        List<Staple> shown = PlayNow.first(MINE, pick);
        assertEquals(Arrays.asList("c", "a", "b"), Arrays.asList(shown.get(0).id, shown.get(1).id, shown.get(2).id));
    }

    @Test public void theDefaultWhenTodaysPickIsNotStarred() {
        assertEquals("b", PlayNow.pick(MINE, Arrays.asList("gone", "b")));
    }

    @Test public void noRuleNoPlayNowAndTheOrderStands() {
        assertEquals("", PlayNow.pick(MINE, Collections.emptyList()));
        assertEquals("a", PlayNow.first(MINE, "").get(0).id);
    }
}
