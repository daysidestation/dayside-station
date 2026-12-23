package dev.daysidestation.dayside.cap.notifications.shell;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import dev.daysidestation.dayside.shellkit.NotificationChoices;

import org.junit.Test;

public class NotificationCategoriesTest {
    /** Each word says what the person sees and hears, never a loudness name that reads as "hidden". */
    @Test public void importanceReadsAsWhatThePersonSees() {
        assertEquals("Off", NotificationCategories.level(0));
        assertEquals("Off", NotificationCategories.level(-1000));
        assertEquals("In the list only", NotificationCategories.level(1));
        assertEquals("Shown, no sound", NotificationCategories.level(2));
        assertEquals("Shown with sound", NotificationCategories.level(3));
        assertEquals("Pops up with sound", NotificationCategories.level(4));
        assertEquals("Pops up with sound", NotificationCategories.level(5));
    }

    @Test public void theOldLoudnessWordsAreGone() {
        for (int i = -1; i <= 5; i++) {
            String w = NotificationCategories.level(i);
            assertFalse(w, w.equals("Silent") || w.equals("Sound") || w.equals("Urgent"));
        }
    }

    @Test public void aSwitchedCategoryReadsItsLevelWhenOnAndOffWhenOff() {
        assertEquals("Shown, no sound", NotificationCategories.state("dayside_uploads", 2, false, true));
        assertEquals("Pops up with sound", NotificationCategories.state("push-general-alert", 4, false, true));
        assertEquals("Off", NotificationCategories.state("push-general-alert", 4, false, false));
    }

    @Test public void androidBlockingItReadsOffWhateverTheAppSwitchSays() {
        assertEquals("Off", NotificationCategories.state("push-general-low", 2, true, true));
        assertEquals("Off", NotificationCategories.state("push-general-low", 0, false, true));
        assertEquals("Off", NotificationCategories.state("dayside_recording", 2, true, true));
    }

    /** Android raises a foreground service's category to low: on, the card is there while the link runs. */
    @Test public void connectedToHomeSaysItIsShownWhileConnected() {
        assertEquals("Shown while connected", NotificationCategories.state("dayside_push_link_2", 1, false, true));
        assertEquals("Shown while connected", NotificationCategories.state("dayside_push_link_2", 2, false, true));
        assertEquals("Off", NotificationCategories.state("dayside_push_link_2", 2, false, false));
    }

    @Test public void aServicesOwnNoticeSaysWhenItShows() {
        assertEquals("Shown while recording", NotificationCategories.state("dayside_recording", 2, false, true));
        assertEquals("Shown while playing", NotificationCategories.state("default_channel_id", 2, false, true));
        assertEquals("Shown while a play starts", NotificationCategories.state("dayside_play_start", 2, false, true));
        assertEquals("Shown while running in the background", NotificationCategories.state("dayside_service", 1, false, true));
    }

    /** Downloads off stops the keep and undo notices; the running download's own card is Android's. */
    @Test public void downloadsOffSaysTheDownloadCardStays() {
        assertEquals("Off", NotificationCategories.state("dayside_downloads", 2, false, false));
        assertEquals("Shown while downloading", NotificationCategories.state("dayside_downloads_running", 2, false, true));
        assertEquals("Shown, no sound", NotificationCategories.state("dayside_downloads", 2, false, true));
    }

    @Test public void everyCategoryWithoutASwitchSaysWhenItShows() {
        for (String id : new String[] { "dayside_recording", "default_channel_id", "dayside_play_start", "dayside_service" }) {
            assertFalse(id, NotificationChoices.switchable(id));
            assertTrue(id, NotificationCategories.shownWhile(id).startsWith("Shown while "));
        }
        assertEquals("", NotificationCategories.shownWhile("push-general-low"));
        assertEquals("", NotificationCategories.shownWhile(null));
    }

    @Test public void householdIsThePushesAndTheCar() {
        assertTrue(NotificationCategories.household("push-general-low"));
        assertTrue(NotificationCategories.household("push-donow-approvals-alert"));
        assertTrue(NotificationCategories.household("dayside-car"));
        assertFalse(NotificationCategories.household("dayside_push_link_2"));
        assertFalse(NotificationCategories.household("dayside_general"));
        assertFalse(NotificationCategories.household("default_channel_id"));
        assertFalse(NotificationCategories.household(null));
    }

    @Test public void theAppsOwnGroupReadsAsNone() {
        assertEquals("", NotificationCategories.groupLabel("Dayside"));
        assertEquals("", NotificationCategories.groupLabel(null));
        assertEquals("Calendar", NotificationCategories.groupLabel("Calendar"));
    }

    @Test public void aCategoryWithoutDescriptionSaysWhatItIsFor() {
        assertEquals("Own words", NotificationCategories.purpose("x", " Own words "));
        assertEquals("What is playing, with its controls", NotificationCategories.purpose("default_channel_id", ""));
        assertEquals("Household pushes that ask for attention", NotificationCategories.purpose("push-calendar-alert", null));
        assertEquals("", NotificationCategories.purpose("something-else", ""));
    }

    // ── the collapsed group header, the row order and the row names ──

    @Test public void theSummarySaysHowManyAreOnAndOff() {
        assertEquals("6 on", NotificationCategories.summary(6, 0));
        assertEquals("4 on · 1 off", NotificationCategories.summary(4, 1));
        assertEquals("All off", NotificationCategories.summary(0, 3));
        assertEquals("1 on", NotificationCategories.summary(1, 0));
        assertEquals("", NotificationCategories.summary(0, 0));
    }

    @Test public void aRowCountsOnUnlessItReadsOff() {
        assertTrue(NotificationCategories.on("Pops up with sound"));
        assertTrue(NotificationCategories.on("Shown while recording"));
        assertFalse(NotificationCategories.on("Off"));
    }

    @Test public void theHeaderReadsItsNameSummaryAndWhetherItIsOpen() {
        assertEquals("Household, 6 on, collapsed", NotificationCategories.headerSaid("Household", "6 on", false));
        assertEquals("This phone, 4 on · 1 off, expanded", NotificationCategories.headerSaid("This phone", "4 on · 1 off", true));
    }

    @Test public void householdComesBeforeThisPhone() {
        assertArrayEquals(new String[] { "Household", "This phone" }, NotificationCategories.GROUPS);
        assertEquals("Household", NotificationCategories.groupOf("push-general-low"));
        assertEquals("Household", NotificationCategories.groupOf("dayside-car"));
        assertEquals("This phone", NotificationCategories.groupOf("dayside_push_link_2"));
        assertEquals("This phone", NotificationCategories.groupOf(null));
    }

    /** Switchable first, then by family, then the loudest tier first, then by name. */
    @Test public void rowsSortSwitchableThenFamilyThenTier() {
        java.util.List<String[]> rows = new java.util.ArrayList<>(java.util.Arrays.asList(
                new String[] { "push-household-alerts-low", "Household alerts", "Low priority" },
                new String[] { "dayside_recording", "", "Recording" },
                new String[] { "push-household-alerts-alert", "Household alerts", "Alerts" },
                new String[] { "push-calendar-alert", "Calendar", "Alerts" },
                new String[] { "dayside-car", "", "Dayside in the car" },
                new String[] { "push-approvals-alarm", "approvals", "Alarms" },
                new String[] { "push-approvals-alert", "approvals", "Alerts" }));
        rows.sort(NotificationCategories.rowOrder(r -> r[0], r -> r[1], r -> r[2]));
        java.util.List<String> ids = new java.util.ArrayList<>();
        for (String[] r : rows) ids.add(r[0]);
        assertEquals(java.util.Arrays.asList("dayside-car", "push-approvals-alarm", "push-approvals-alert",
                "push-calendar-alert", "push-household-alerts-alert", "push-household-alerts-low", "dayside_recording"), ids);
    }

    @Test public void aFamilyNameIsCapitalized() {
        assertEquals("Approvals", NotificationCategories.rowName("push-approvals-alert", "Alerts", "approvals", false));
        assertEquals("Approvals", NotificationCategories.capitalized("approvals"));
        assertEquals("", NotificationCategories.capitalized(""));
        assertEquals("", NotificationCategories.capitalized(null));
    }

    /** One tier: the family's name alone; the state line says how loud. */
    @Test public void aFamilyWithOneTierReadsAsItsName() {
        assertEquals("Calendar", NotificationCategories.rowName("push-calendar-alert", "Alerts", "Calendar", false));
        assertEquals("General", NotificationCategories.rowName("push-general-low", "Low priority", "General", false));
    }

    @Test public void aFamilyWithTwoTiersNamesEachTier() {
        assertEquals("Household alerts — urgent", NotificationCategories.rowName("push-household-alerts-alert", "Alerts", "Household alerts", true));
        assertEquals("Household alerts — low priority", NotificationCategories.rowName("push-household-alerts-low", "Low priority", "Household alerts", true));
        assertEquals("Approvals — urgent, no sound", NotificationCategories.rowName("push-approvals-alert-mute", "Alerts without sound", "approvals", true));
        assertEquals("Approvals — alarm", NotificationCategories.rowName("push-approvals-alarm", "Alarms", "approvals", true));
    }

    @Test public void aCategoryOutsideTheFamiliesKeepsItsOwnName() {
        assertEquals("Dayside in the car", NotificationCategories.rowName("dayside-car", "Dayside in the car", "", false));
        assertEquals("Connected to home", NotificationCategories.rowName("dayside_push_link_2", "Connected to home", "", false));
        assertEquals("Calendar · Reminders", NotificationCategories.rowName("other", "Reminders", "calendar", false));
        assertEquals("Uploads", NotificationCategories.rowName("dayside_uploads", "Uploads", "Uploads", false));
    }

    /** A bare family id that reached Android as the group's name reads in sentence case here too. */
    @Test public void aBareFamilyIdReadsInSentenceCase() {
        assertEquals("Household alerts", NotificationCategories.sentence("household-alerts"));
        assertEquals("DoNow approvals", NotificationCategories.sentence("DoNow approvals"));
        assertEquals("Household alerts — urgent", NotificationCategories.rowName("push-household-alerts-alert", "Alerts", "household-alerts", true));
    }

    /** The app's own setup notices never read "General", the household's push family of that name. */
    @Test public void theAppsGeneralCategoryIsCalledSetupAndAppNotices() {
        assertEquals("Setup and app notices", NotificationCategories.rowName("dayside_general", "General", "", false));
        assertEquals("Setup and app notices", NotificationCategories.rowName("dayside_general", "Setup and app notices", "", false));
        assertEquals("General", NotificationCategories.rowName("push-general-low", "Low priority", "General", false));
    }

    /** Every word on the page is in sentence case: a capital first letter, and no Title Case. */
    @Test public void theWordsAreInSentenceCase() {
        String[] words = {
                NotificationCategories.summary(4, 1), NotificationCategories.summary(0, 2),
                NotificationCategories.rowName("push-household-alerts-low", "Low priority", "household alerts", true),
                NotificationCategories.rowName("dayside_general", "General", "", false),
                NotificationCategories.level(1), NotificationCategories.level(2), NotificationCategories.level(3), NotificationCategories.level(4),
                NotificationCategories.state("dayside_push_link_2", 1, false, true),
                NotificationCategories.shownWhile("dayside_service"),
                NotificationCategories.SOUND_ROW, NotificationCategories.GROUPS[0], NotificationCategories.GROUPS[1] };
        for (String w : words) {
            assertFalse(w, w.isEmpty());
            char first = w.charAt(0);
            assertTrue(w, Character.isDigit(first) || Character.isUpperCase(first));
            String[] parts = w.split(" ");
            for (int i = 1; i < parts.length; i++) {
                assertFalse(w, !parts[i].isEmpty() && Character.isUpperCase(parts[i].charAt(0)));
            }
        }
    }
}
