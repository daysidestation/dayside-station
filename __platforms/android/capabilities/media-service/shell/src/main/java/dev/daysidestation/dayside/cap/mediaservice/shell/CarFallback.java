package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.FailureWords;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * What a car's list shows when home did not answer it. Pure.
 *
 * In order: the page this process showed last time (memory), the first page saved on disk
 * (CarBrowseStore), a "Can't reach home" row, or a library error. A stale list leads with
 * the same row, so the driver knows it is old; the root never does (its entries are the
 * car's tabs, and a notice would take one). The row is browsable: opening it asks home for
 * the level again, so it is also the Try again.
 *
 * Media3 1.1.1 turns only an expired-authentication library error (with fixed wording)
 * into an error state with a resolution button on the head unit; there is no such state
 * for an unreachable server, so the list itself says it.
 */
final class CarFallback {
    enum Source { MEMORY, DISK, NOTICE, ERROR }

    /** A retry row's id: this prefix and the level it asks for again. */
    static final String RETRY_PREFIX = "retry:";

    static final String TITLE_UNREACHABLE = "Can't reach home";
    static final String TITLE_REFUSED = "Home refused this phone";

    /** Failures home's being away does not explain: an old list or a retry row would not help. */
    private static final Set<String> NOT_REACHABILITY = new HashSet<>(Arrays.asList(
            "bad_request", "bad-request", "not_configured", "not an answer", "not_found", "not-found"));

    private CarFallback() { }

    static boolean isRetry(String id) {
        return id != null && id.startsWith(RETRY_PREFIX);
    }

    static String retryId(String parentId) {
        return RETRY_PREFIX + target(parentId);
    }

    /** The level a browse asks for: a retry row's own level, else the id itself. */
    static String target(String id) {
        String t = id == null ? "" : id;
        while (t.startsWith(RETRY_PREFIX)) t = t.substring(RETRY_PREFIX.length());
        return t.isEmpty() ? NodeItems.ROOT : t;
    }

    /**
     * The cause, from what the payload said (its reason, else its error code; "" when the
     * call itself failed or ran out of time) and whether Android has a validated network.
     */
    static FailureWords.Cause cause(String code, String reason, boolean networkValidated) {
        String r = reason == null || reason.isEmpty() ? code : reason;
        FailureWords.Cause c = FailureWords.cause(r, networkValidated);
        // Home was asked: the payload is up, so this is never "starting".
        return c == FailureWords.Cause.STARTING ? FailureWords.Cause.HOME_SLOW : c;
    }

    /**
     * Where the answer comes from. {@code code}: the payload's error code, or "" when the call
     * failed or the car's deadline ran out.
     */
    static Source choose(String code, FailureWords.Cause cause, int page, boolean inMemory, boolean onDisk) {
        if (inMemory) return Source.MEMORY;
        if (page > 0) return Source.ERROR;
        if (cause == FailureWords.Cause.NOT_FOUND || (code != null && NOT_REACHABILITY.contains(code))) return Source.ERROR;
        if (cause == FailureWords.Cause.REFUSED) return Source.NOTICE;
        return onDisk ? Source.DISK : Source.NOTICE;
    }

    /** The row that says home did not answer {@code parentId}; opening it asks again. */
    static BrowseAnswer.Entry notice(String parentId, FailureWords.Cause cause, boolean stale) {
        boolean refused = cause == FailureWords.Cause.REFUSED;
        String title = refused ? TITLE_REFUSED : TITLE_UNREACHABLE;
        String head = cause == FailureWords.Cause.OFFLINE ? "Offline" : refused ? "Check Dayside on the phone" : FailureWords.HOME_SLOW;
        String subtitle = head + (stale ? " · showing the last saved list" : " · tap to try again");
        return new BrowseAnswer.Entry(retryId(parentId), title, subtitle, null, true, false);
    }

    /** The entries a car is given for {@code source}; null for {@link Source#ERROR}. */
    static List<BrowseAnswer.Entry> entries(Source source, String parentId, int page, FailureWords.Cause cause,
                                            List<BrowseAnswer.Entry> memory, List<BrowseAnswer.Entry> disk) {
        switch (source) {
            case MEMORY: return page > 0 ? memory : stale(parentId, cause, memory);
            case DISK: return stale(parentId, cause, disk);
            case NOTICE: return Collections.singletonList(notice(parentId, cause, false));
            default: return null;
        }
    }

    /** A saved first page as it is given: led by the notice, except the root's tabs. A later page has no notice. */
    private static List<BrowseAnswer.Entry> stale(String parentId, FailureWords.Cause cause, List<BrowseAnswer.Entry> saved) {
        if (NodeItems.ROOT.equals(target(parentId))) return saved;
        List<BrowseAnswer.Entry> out = new ArrayList<>(saved.size() + 1);
        out.add(notice(parentId, cause, true));
        out.addAll(saved);
        return out;
    }
}
