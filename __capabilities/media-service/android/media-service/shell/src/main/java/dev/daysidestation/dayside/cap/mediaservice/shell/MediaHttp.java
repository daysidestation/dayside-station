package dev.daysidestation.dayside.cap.mediaservice.shell;

import androidx.media3.datasource.DefaultHttpDataSource;

import java.util.Locale;

/**
 * How this app fetches media. A web page is never media: away from home a sign-in page can answer in the station's
 * place, with a 200. It is refused before a byte is read, so it is neither played as a damaged song nor kept as one,
 * and the player holds its place (PlaybackRecovery) as for any lost connection.
 */
final class MediaHttp {
    private MediaHttp() { }

    static DefaultHttpDataSource.Factory factory() {
        return new DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(true).setContentTypePredicate(MediaHttp::mayBeMedia);
    }

    static boolean mayBeMedia(String contentType) {
        if (contentType == null) return true;
        String type = contentType.trim().toLowerCase(Locale.ROOT);
        return !type.startsWith("text/html") && !type.startsWith("application/xhtml");
    }
}
