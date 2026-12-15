package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.*;

import org.junit.Test;

/** Phone 387: a YouTube description's promotion and addresses never reach a row or the info block. */
public class DescriptionsTest {
    @Test public void aChannelsPromotionIsDropped() {
        assertEquals("", Descriptions.clean("Please SUBSCRIBE by clicking here: http://www.youtube.com/subscription_center?add_user=x"));
        assertEquals("Waves on a calm shore at dawn.",
                Descriptions.clean("Waves on a calm shore at dawn. Please subscribe for more!\nFollow us on Instagram: https://instagram.com/x\n#relax #sleep"));
    }

    @Test public void addressesGoAndTheWordsStay() {
        assertEquals("Two hours of rain on a cabin roof.", Descriptions.clean("Two hours of rain on a cabin roof. www.example.com"));
        assertEquals("", Descriptions.clean("Website: https://example.com"));
    }

    @Test public void anOrdinarySummaryIsUntouched() {
        String film = "Eight-year-old Kevin McCallister makes the most of the situation after his family unwittingly leaves him behind.";
        assertEquals(film, Descriptions.clean(film));
        assertEquals("", Descriptions.clean(null));
        assertEquals("", Descriptions.clean("   "));
    }
}
