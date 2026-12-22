package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.app.Activity;

import dev.daysidestation.dayside.shellkit.ItemSheet;
import dev.daysidestation.dayside.shellkit.MediaFacts;
import dev.daysidestation.dayside.shellkit.Relations;
import dev.daysidestation.dayside.shellkit.ShowContext;

import java.util.function.Consumer;

/**
 * Opens what an item is part of, who made it or where it was started from (Relations): the "Go to" rows of Now
 * playing's ⋮ and of a queue row's sheet, the person line and the source line. A page opened while a screen is
 * controlled is scoped to that screen. The page is never armed with the item: an armed button starts its item from
 * the place home last heard, which is behind the place of one that is playing.
 */
final class GoTo {
    private GoTo() { }

    /** One row for each place in {@code r}'s list. */
    static void rows(ItemSheet sheet, Relations r, Consumer<Relations.Target> open) {
        for (Relations.Target to : r.goTo()) sheet.row(icon(to), to.label, () -> open.accept(to));
    }

    private static int icon(Relations.Target to) {
        if (to.id.isEmpty() || "artist".equals(to.kind)) return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_person;
        return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_album;
    }

    /**
     * @param media      what home said of the item {@code to} is of
     * @param onlySeason the item's season is its show's only one (OneSeason)
     * @param device     the screen being controlled, "" for this phone
     */
    static void open(Activity a, Relations.Target to, MediaFacts media, boolean onlySeason, String device, String deviceName) {
        if (to.id.isEmpty()) {
            BrowseActivity.search(a, to.title, searchGroup(media.words().kind), device, deviceName);
            return;
        }
        String page = ShowContext.page(to.id);
        MediaFacts words = words(to, media);
        if ("season".equals(to.page)) BrowseActivity.openSeason(a, page, media.relations().showTitle(), to.title, onlySeason, device, deviceName, words);
        else BrowseActivity.openPage(a, page, to.page, to.title, device, deviceName, words);
    }

    /** What is known of the page: the item's words name only what it is directly in. */
    static MediaFacts words(Relations.Target to, MediaFacts media) {
        return to.parent ? PageWords.container(media, to.id) : MediaFacts.NONE;
    }

    /** The search group shown first for a person of an item of {@code kind}; "" for none. */
    static String searchGroup(String kind) {
        return "music".equals(kind) ? "artists" : "book".equals(kind) ? "books" : "";
    }
}
