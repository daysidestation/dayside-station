package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.app.Activity;

import dev.daysidestation.dayside.shellkit.ItemSheet;
import dev.daysidestation.dayside.shellkit.MediaFacts;
import dev.daysidestation.dayside.shellkit.Relations;
import dev.daysidestation.dayside.shellkit.ShowContext;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/**
 * Opens what an item is part of, who made it or where it was started from (Relations): the "Go to" rows of Now
 * playing's ⋮ and of a queue row's sheet, the person line and the source line. A page opened while a screen is
 * controlled is scoped to that screen. The page is never armed with the item: an armed button starts its item from
 * the place home last heard, which is behind the place of one that is playing.
 */
final class GoTo {
    private GoTo() { }

    /**
     * What an item's "Go to" offers. {@code onlySeason}: its season is its show's only one, and the show's page gives
     * way to it (OneSeason), so the season's row is the one for both.
     */
    static List<Relations.Target> list(Relations r, boolean onlySeason) {
        boolean season = false;
        for (Relations.Target to : r.goTo()) if ("season".equals(to.kind)) season = true;
        List<Relations.Target> out = new ArrayList<>();
        for (Relations.Target to : r.goTo()) if (!(onlySeason && season && "show".equals(to.kind))) out.add(to);
        return out;
    }

    /** {@link #list} for a queue row, which has no person line: the makers too, but for one whose page is offered already. */
    static List<Relations.Target> queueList(Relations r, boolean onlySeason) {
        List<Relations.Target> out = list(r, onlySeason);
        for (Relations.Target p : r.people()) {
            boolean there = false;
            for (Relations.Target to : r.goTo()) if (!p.id.isEmpty() && p.id.equals(to.id)) there = true;
            if (!there) out.add(p);
        }
        return out;
    }

    /** One row for each place in {@code list}. */
    static void rows(ItemSheet sheet, List<Relations.Target> list, Consumer<Relations.Target> open) {
        for (Relations.Target to : list) sheet.row(icon(to), to.label, () -> open.accept(to));
    }

    private static int icon(Relations.Target to) {
        if (to.id.isEmpty() || "artist".equals(to.kind)) return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_person;
        return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_album;
    }

    /**
     * @param media      what home said of the item {@code to} is of
     * @param contentId  that item's content id
     * @param onlySeason the item's season is its show's only one (OneSeason)
     * @param device     the screen being controlled, "" for this phone
     */
    static void open(Activity a, Relations.Target to, MediaFacts media, String contentId, boolean onlySeason, String device, String deviceName) {
        if (to.id.isEmpty()) {
            BrowseActivity.search(a, to.title, searchGroup(media.words().kind), device, deviceName);
            return;
        }
        String page = page(to, contentId);
        MediaFacts words = words(to, media);
        if ("season".equals(to.page)) BrowseActivity.openSeason(a, page, media.relations().showTitle(), to.title, onlySeason, device, deviceName, words);
        else BrowseActivity.openPage(a, page, to.page, to.title, device, deviceName, words);
    }

    /** The page {@code to} opens: a poem's collection and a talk's conference as the Library has them, else home's id for it. */
    static String page(Relations.Target to, String contentId) {
        String text = to.parent && "collection".equals(to.kind) ? TextRows.container(contentId) : "";
        return ShowContext.page(text.isEmpty() ? to.id : text);
    }

    /** The person line for TalkBack when a tap opens a sheet of its names; null for one name (the line is read as it is). */
    static String sayPeople(String line, int people) { return people > 1 ? line + ". Opens a choice of names" : null; }

    /** The source line for TalkBack; null for none. */
    static String saySource(Relations.Target source) { return source == null ? null : source.label + ". Open " + source.title; }

    /** What is known of the page: the item's words name only what it is directly in. */
    static MediaFacts words(Relations.Target to, MediaFacts media) {
        return to.parent ? PageWords.container(media, to.id) : MediaFacts.NONE;
    }

    /** The search group shown first for a person of an item of {@code kind}; "" for none. */
    static String searchGroup(String kind) {
        return "music".equals(kind) ? "artists" : "book".equals(kind) ? "books" : "";
    }
}
