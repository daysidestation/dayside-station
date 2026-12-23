package dev.daysidestation.dayside.cap.notifications;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.SpecialPermissions;
import dev.daysidestation.dayside.core.spi.LocalNotices;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

public class PermissionDoctorTest {
    static final class Notices implements LocalNotices {
        final List<String> calls = new ArrayList<>();
        @Override public void post(String id, String channel, String title, String text, String linkUri) {
            calls.add("post " + id + " | " + channel + " | " + title + " | " + text + " | " + linkUri);
        }
        @Override public void cancel(String id) { calls.add("cancel " + id); }
    }

    private static final List<SpecialPermissions.Entry> DECLARED = Arrays.asList(
            new SpecialPermissions.Entry("full-screen", "fullScreenIntent", "Full-screen alerts", "Show alarms over the lock screen.", "", "", false, java.util.Collections.<String>emptyList(), "push-receiver"),
            new SpecialPermissions.Entry("battery", "batteryUnrestricted", "Unrestricted battery", "Keep the link in Doze.", "", "", false, java.util.Collections.<String>emptyList(), "push-receiver"));

    private final Set<String> granted = new HashSet<>();
    private final Set<String> switchedOff = new HashSet<>();
    private final Notices notices = new Notices();
    private final List<String> log = new ArrayList<>();
    private final PermissionDoctor doctor = new PermissionDoctor(DECLARED, granted::contains, id -> !switchedOff.contains(id), notices, log::add);

    @Test public void postsOneNoticePerMissingCheckThatOpensItsGrantLink() {
        granted.add("batteryUnrestricted");
        doctor.run();
        assertEquals(Arrays.asList(
                "post perm-full-screen | general | Allow Full-screen alerts | Show alarms over the lock screen. | dayside://settings/permission/full-screen",
                "cancel perm-battery"), notices.calls);
        assertEquals(Boolean.FALSE, doctor.states().get("full-screen"));
        assertEquals(Boolean.TRUE, doctor.states().get("battery"));
    }

    @Test public void clearsTheNoticeWhenTheGrantArrivesAndSaysNothingWhenNothingChanged() {
        doctor.run();
        notices.calls.clear();
        log.clear();
        doctor.run();
        assertTrue("an unchanged run posts and logs nothing", notices.calls.isEmpty() && log.isEmpty());
        granted.add("fullScreenIntent");
        doctor.run();
        assertEquals(Arrays.asList("cancel perm-full-screen"), notices.calls);
        assertEquals(Arrays.asList("permission.check full-screen granted=true"), log);
    }

    @Test public void aCheckThatCannotBeAnsweredIsNotShownAsMissing() {
        PermissionDoctor d = new PermissionDoctor(DECLARED, check -> {
            if ("fullScreenIntent".equals(check)) throw new NoSuchMethodError("older shell");
            return true;
        }, id -> true, notices, log::add);
        d.run();
        assertEquals(Arrays.asList("cancel perm-battery"), notices.calls);
        assertNull(d.states().get("full-screen"));
    }

    @Test public void aRefusedNoticeIsLoggedAndTheRunGoesOn() {
        LocalNotices refusing = new LocalNotices() {
            @Override public void post(String id, String channel, String title, String text, String linkUri) {
                throw new IllegalArgumentException("no");
            }
            @Override public void cancel(String id) { notices.cancel(id); }
        };
        granted.add("batteryUnrestricted");
        new PermissionDoctor(DECLARED, granted::contains, id -> true, refusing, log::add).run();
        assertTrue(log.toString(), log.contains("permission notice full-screen not shown: IllegalArgumentException"));
        assertEquals(Arrays.asList("cancel perm-battery"), notices.calls);
    }

    @Test public void theNoticeIdsFitTheNoticeRules() {
        // Notice ids are [a-z0-9-]{1,40}; a special permission id is [a-z-]{1,32}.
        String longest = "abcdefghijklmnopqrstuvwxyzabcdef";
        assertTrue(PermissionDoctor.noticeId(longest).matches("[a-z0-9-]{1,40}"));
    }

    private static final List<SpecialPermissions.Entry> SWITCHABLE = Arrays.asList(
            new SpecialPermissions.Entry("nfc", "nfcOn", "NFC", "Read stickers.", "Tap a sticker.", "Your home server only.", true, java.util.Collections.<String>emptyList(), "nfc-tap"),
            new SpecialPermissions.Entry("battery", "batteryUnrestricted", "Unrestricted battery", "Doze.", "On time.", "Stays on this phone.", false, java.util.Collections.<String>emptyList(), "push-receiver"));

    @Test public void aFeatureSwitchedOffIsNotAskedForAndReportsOff() {
        PermissionDoctor d = new PermissionDoctor(SWITCHABLE, granted::contains, id -> !switchedOff.contains(id), notices, log::add);
        switchedOff.add("nfc");
        // Only a switchable entry reads its switch.
        switchedOff.add("battery");
        d.run();
        assertEquals(Arrays.asList(
                "cancel perm-nfc",
                "post perm-battery | general | Allow Unrestricted battery | Doze. | dayside://settings/permission/battery"), notices.calls);
        assertEquals(PermissionDoctor.OFF, d.states().get("nfc"));
        assertEquals(Boolean.FALSE, d.states().get("battery"));
        assertTrue(log.toString(), log.contains("permission.check nfc off"));
    }

    @Test public void aFeatureSwitchedBackOnIsAskedForAgain() {
        PermissionDoctor d = new PermissionDoctor(SWITCHABLE, granted::contains, id -> !switchedOff.contains(id), notices, log::add);
        granted.add("batteryUnrestricted");
        switchedOff.add("nfc");
        d.run();
        notices.calls.clear();
        switchedOff.clear();
        d.run();
        assertEquals(Arrays.asList("post perm-nfc | general | Allow NFC | Read stickers. | dayside://settings/permission/nfc"), notices.calls);
        assertEquals(Boolean.FALSE, d.states().get("nfc"));
    }

    private static final List<SpecialPermissions.Entry> TRAIL = Arrays.asList(
            new SpecialPermissions.Entry("location", "fineLocation", "Location", "Trail.", "", "", true, Arrays.<String>asList(), "location"),
            new SpecialPermissions.Entry("location-background", "backgroundLocation", "Location all the time", "Closed.", "", "", true,
                    Arrays.asList("location"), "location"),
            new SpecialPermissions.Entry("activity", "activityRecognition", "Physical activity", "Walking.", "", "", true,
                    Arrays.asList("location", "location-background"), "location"),
            new SpecialPermissions.Entry("location-on", "locationOn", "Location on", "Switch.", "", "", false,
                    Arrays.asList("location", "location-background"), "location"));

    /** Location or Location all the time switched off: none of the trail's grants is asked for. */
    @Test public void anEntryWhoseRequiredSwitchIsOffIsNotAskedForAndItsNoticeIsCancelled() {
        PermissionDoctor d = new PermissionDoctor(TRAIL, granted::contains, id -> !switchedOff.contains(id), notices, log::add);
        d.run();
        assertEquals("all four missing, all four asked for", 4, notices.calls.size());
        notices.calls.clear();
        switchedOff.add("location");
        d.run();
        assertEquals(Arrays.asList("cancel perm-location", "cancel perm-location-background", "cancel perm-activity", "cancel perm-location-on"),
                notices.calls);
        for (String id : new String[] { "location", "location-background", "activity", "location-on" }) {
            assertEquals(id, PermissionDoctor.OFF, d.states().get(id));
        }
        notices.calls.clear();
        switchedOff.clear();
        switchedOff.add("location-background");
        d.run();
        assertEquals("only Location is asked for again", Arrays.asList(
                "post perm-location | general | Allow Location | Trail. | dayside://settings/permission/location"), notices.calls);
        assertEquals(PermissionDoctor.OFF, d.states().get("activity"));
        assertEquals(PermissionDoctor.OFF, d.states().get("location-on"));
    }
}
