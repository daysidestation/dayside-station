package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.net.Uri;
import android.os.Bundle;

import androidx.media3.common.MediaItem;

/**
 * A play request's extras (Shuffle, video, the source's name), built so they reach the player. A MediaController sends
 * an item as a bundle, and Media3 leaves out request metadata that equals the empty one; that comparison looks at the
 * address and the search words only, so extras alone never arrive. Such a request gets {@link #ADDRESS}, which nothing
 * reads. The one place request metadata is built (RequestExtrasTest).
 */
final class RequestExtras {
    static final String ADDRESS = "dayside:request";

    private RequestExtras() { }

    /** A copy of the item's extras to add to; empty when it has none. */
    static Bundle of(MediaItem item) {
        MediaItem.RequestMetadata m = item.requestMetadata;
        return m == null || m.extras == null ? new Bundle() : new Bundle(m.extras);
    }

    /** {@code item} with {@code extras} as its request's; its own address and search words are kept. */
    static MediaItem put(MediaItem item, Bundle extras) {
        MediaItem.RequestMetadata m = item.requestMetadata;
        String search = m == null ? null : m.searchQuery;
        String address = address(m == null || m.mediaUri == null ? null : m.mediaUri.toString(), search);
        return item.buildUpon().setRequestMetadata(new MediaItem.RequestMetadata.Builder()
                .setMediaUri(address == null ? null : Uri.parse(address))
                .setSearchQuery(search)
                .setExtras(extras).build()).build();
    }

    /** The address a request with extras is sent with: its own, none beside search words, else {@link #ADDRESS}. */
    static String address(String own, String search) {
        return own != null ? own : search != null ? null : ADDRESS;
    }
}
