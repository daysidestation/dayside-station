package dev.daysidestation.dayside.cap.notifications;

import dev.daysidestation.dayside.core.SpecialPermissions;
import dev.daysidestation.dayside.core.spi.LocalNotices;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Predicate;

/**
 * Runs each special permission this build declares (capability.yml `specialPermissions:`)
 * at payload start and every time the app comes to the front. A missing one is one notice,
 * "Allow <label>", with the capability's why, whose tap opens
 * dayside://settings/permission/<id>, This device at that permission's card; a granted one has its
 * notice removed. An entry the person switched off (`switch: true`, setting
 * feature.<id>.on false), or one with a switch it requires (`requires:`) off, is not
 * checked: its notice is removed and its state is "off".
 * A line `permission.check <id> granted=<true|false>` (or `off`) is logged when an
 * answer changes, never on a run that changed nothing.
 */
final class PermissionDoctor {
    /** Whether a check passes now (shell-kit SpecialPermissionChecks on the phone). */
    interface Checks { boolean granted(String check); }

    static final String NOTICE_PREFIX = "perm-";
    static final String LINK_PREFIX = "dayside://settings/permission/";
    /** The state of an entry whose feature the person switched off. */
    static final String OFF = "off";

    private final List<SpecialPermissions.Entry> entries;
    private final Checks checks;
    /** Whether an id's feature is switched on (asked only of a switchable entry's own id or one it requires). */
    private final Predicate<String> switchedOn;
    private final LocalNotices notices;
    private final Consumer<String> log;
    /** id → Boolean granted, or OFF. */
    private final Map<String, Object> last = new LinkedHashMap<>();

    PermissionDoctor(List<SpecialPermissions.Entry> entries, Checks checks, Predicate<String> switchedOn,
                     LocalNotices notices, Consumer<String> log) {
        this.entries = entries;
        this.checks = checks;
        this.switchedOn = switchedOn;
        this.notices = notices;
        this.log = log;
    }

    static String noticeId(String id) { return NOTICE_PREFIX + id; }

    static String link(String id) { return LINK_PREFIX + id; }

    /** One pass over every declared check. Answers each id's state. */
    synchronized Map<String, Object> run() {
        for (SpecialPermissions.Entry e : entries) {
            if (!SpecialPermissions.checked(e, switchedOn)) {
                Object before = last.put(e.id, OFF);
                if (OFF.equals(before)) continue;
                log.accept("permission.check " + e.id + " off");
                try {
                    notices.cancel(noticeId(e.id));
                } catch (RuntimeException refused) {
                    log.accept("permission notice " + e.id + " not cancelled: " + refused.getClass().getSimpleName());
                }
                continue;
            }
            // Switched back on: asked about again, as on a first run.
            if (OFF.equals(last.get(e.id))) last.remove(e.id);
            boolean granted;
            try {
                granted = checks.granted(e.check);
            } catch (RuntimeException | LinkageError unknown) {
                // An installed shell older than the check, or an Android that will not say: not shown as missing.
                continue;
            }
            Object before = last.put(e.id, granted);
            if (Boolean.valueOf(granted).equals(before)) continue;
            log.accept("permission.check " + e.id + " granted=" + granted);
            try {
                // Asked by the feature when it is first used (a microphone, a camera): never nagged for here.
                if (granted || e.onUse) {
                    notices.cancel(noticeId(e.id));
                } else {
                    notices.post(noticeId(e.id), LocalNotices.GENERAL, "Allow " + e.label, e.why, link(e.id));
                }
            } catch (RuntimeException refused) {
                log.accept("permission notice " + e.id + " not shown: " + refused.getClass().getSimpleName());
            }
        }
        return states();
    }

    /** The last answer for each id: true, false or OFF; a check not run yet is absent. */
    synchronized Map<String, Object> states() {
        return new LinkedHashMap<>(last);
    }
}
