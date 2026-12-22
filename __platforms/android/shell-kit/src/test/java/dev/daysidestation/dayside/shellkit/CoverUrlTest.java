package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class CoverUrlTest {
    private static final String THUMB = "https://example.test/api/v1/proxy/plex/library/metadata/56088/thumb/1792142347";

    @Test public void aPlexImageIsAskedForAtOneSize() {
        assertEquals(THUMB + "?w=1200&h=1200", CoverUrl.sized(THUMB));
        assertEquals(THUMB + "?X-Plex=1&w=1200&h=1200", CoverUrl.sized(THUMB + "?X-Plex=1"));
    }

    @Test public void othersAndAlreadySizedOnesAreLeftAlone() {
        assertEquals(THUMB + "?w=300&h=300", CoverUrl.sized(THUMB + "?w=300&h=300"));
        String resize = "https://example.test/api/v1/proxy/plex/photo/:/transcode?width=40&url=x";
        assertEquals(resize, CoverUrl.sized(resize));
        assertEquals("https://i.ytimg.com/vi/x/maxresdefault.jpg", CoverUrl.sized("https://i.ytimg.com/vi/x/maxresdefault.jpg"));
    }

    /** Phone 390: a refused resize (404 for every Silly Symphony still) is tried again as it is. */
    @org.junit.Test public void aRefusedResizeIsTriedPlain() throws Exception {
        String plain = "https://h/api/v1/proxy/plex/library/metadata/452896/thumb/1";
        org.junit.Assert.assertTrue(CoverUrl.unsizedAfter(CoverUrl.sized(plain), plain));
        String other = "https://i.ytimg.com/vi/x/hqdefault.jpg";
        org.junit.Assert.assertFalse(CoverUrl.unsizedAfter(CoverUrl.sized(other), other));
        String art = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/shellkit/PlaylistArtwork.java")), java.nio.charset.StandardCharsets.UTF_8);
        org.junit.Assert.assertTrue(art.contains("if (got == null && CoverUrl.unsizedAfter(sized, url)) got = fetchOnce(url, hops);"));
    }
}
