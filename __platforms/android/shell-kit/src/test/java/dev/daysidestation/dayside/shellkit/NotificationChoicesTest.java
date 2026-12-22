package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import org.junit.Test;

public class NotificationChoicesTest {
    @Test public void householdAndAppCategoriesCanBeSwitched() {
        for (String id : new String[] { "dayside_general", "dayside_uploads", "dayside_downloads", "dayside-car",
                "push-household-alerts-alert", "push-household-alerts-low", "push-general-low", "dayside_push_link_2" }) {
            assertTrue(id, NotificationChoices.switchable(id));
        }
    }

    @Test public void noticesARunningServiceMustShowHaveNoSwitch() {
        for (String id : new String[] { "dayside_recording", "default_channel_id", "dayside_play_start", "dayside_service", "dayside_downloads_running" }) {
            assertFalse(id, NotificationChoices.switchable(id));
        }
    }

    @Test public void noCategoryIsNotSwitchable() {
        assertFalse(NotificationChoices.switchable(null));
        assertFalse(NotificationChoices.switchable(""));
    }

    @Test public void withoutAContextEverythingIsAllowed() {
        assertTrue(NotificationChoices.allows(null, "dayside_general"));
    }
}
