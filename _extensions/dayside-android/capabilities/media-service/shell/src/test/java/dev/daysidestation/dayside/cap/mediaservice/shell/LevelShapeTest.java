package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.shellkit.WindowClass;

import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** A browse level's shape from its rows (owner, 2026-12-15: grids, not lists). */
public class LevelShapeTest {
    private static JSONObject row(String id, String art) throws Exception {
        JSONObject r = new JSONObject().put("id", id).put("title", id);
        if (art != null) r.put("artUrl", art);
        return r;
    }

    private static List<String> kinds(int n, String k) { return new ArrayList<>(Collections.nCopies(n, k)); }

    @Test public void filmsShowsAndSeasonsArePosters() throws Exception {
        List<JSONObject> rows = new ArrayList<>();
        for (int i = 0; i < 6; i++) rows.add(row("p:plex:" + i, "https://h/" + i).put("video", true).put("kind", "movie"));
        rows.add(row("m:50|plex:1", null));
        assertEquals(LevelShape.Shape.POSTERS, LevelShape.of(rows, kinds(7, "movie")));
    }

    @Test public void tallArtIsPostersEvenWithoutVideoFacts() throws Exception {
        List<JSONObject> rows = new ArrayList<>();
        for (int i = 0; i < 5; i++) rows.add(row("c:plex:" + i, "https://h/" + i).put("artShape", "tall"));
        assertEquals(LevelShape.Shape.POSTERS, LevelShape.of(rows, kinds(5, "artist")));
    }

    @Test public void rowsWithTheirOwnArtAreCovers() throws Exception {
        List<JSONObject> rows = new ArrayList<>();
        for (int i = 0; i < 5; i++) rows.add(row("c:plex:" + i, "https://h/" + i).put("artShape", "square"));
        assertEquals(LevelShape.Shape.COVERS, LevelShape.of(rows, kinds(5, "artist")));
    }

    @Test public void authorsAndPlainListsAreTwoColumnsOfText() throws Exception {
        List<JSONObject> authors = new ArrayList<>();
        // Authors have a portrait address, but are people: words, never a wall of empty portraits.
        for (int i = 0; i < 6; i++) authors.add(row("c:plex:" + i, "https://h/" + i));
        assertEquals(LevelShape.Shape.TEXT, LevelShape.of(authors, kinds(6, "author")));
        List<JSONObject> plain = new ArrayList<>();
        for (int i = 0; i < 6; i++) plain.add(row("c:list:" + i, i == 0 ? "https://h/0" : null));
        assertEquals(LevelShape.Shape.TEXT, LevelShape.of(plain, kinds(6, "album")));
    }

    @Test public void rowsThatAllShareOnePictureAreText() throws Exception {
        List<JSONObject> songs = new ArrayList<>();
        for (int i = 1; i <= 8; i++) songs.add(row("p:singalong:hymn/" + i + "|shelf:hymns", "https://h/collection-icon/hymn"));
        assertEquals(LevelShape.Shape.TEXT, LevelShape.of(songs, kinds(8, "album")));
        // Three rows that happen to share art still show it.
        List<JSONObject> few = new ArrayList<>();
        for (int i = 0; i < 3; i++) few.add(row("c:plex:" + i, "https://h/same"));
        assertEquals(LevelShape.Shape.COVERS, LevelShape.of(few, kinds(3, "album")));
    }

    @Test public void moreRowsAndHeadingsDoNotCountAndNoContentIsPlainRows() throws Exception {
        List<JSONObject> rows = new ArrayList<>();
        rows.add(row("m:50|x:1", null));
        rows.add(row("h:1", null).put("kind", "section"));
        assertEquals(LevelShape.Shape.ROWS, LevelShape.of(rows, kinds(2, "")));
        assertFalse(LevelShape.grid(LevelShape.Shape.ROWS));
        assertTrue(LevelShape.grid(LevelShape.Shape.TEXT));
    }

    @Test public void threeArtCellsAcrossAPhoneTwoTextColumnsMoreOnATablet() {
        // A 360 dp phone has 328 dp between its margins, a 412 dp one 380.
        for (int content : new int[] { 328, 380 }) {
            assertEquals(3, WindowClass.columns(content, LevelShape.ART_MIN_DP, LevelShape.GAP_DP, LevelShape.ART_MAX_COLUMNS));
            assertEquals(2, WindowClass.columns(content, LevelShape.TEXT_MIN_DP, LevelShape.GAP_DP, LevelShape.TEXT_MAX_COLUMNS));
        }
        assertEquals(LevelShape.ART_MAX_COLUMNS, WindowClass.columns(1200, LevelShape.ART_MIN_DP, LevelShape.GAP_DP, LevelShape.ART_MAX_COLUMNS));
        assertEquals(4, WindowClass.columns(1200, LevelShape.TEXT_MIN_DP, LevelShape.GAP_DP, LevelShape.TEXT_MAX_COLUMNS));
        assertEquals(1.5f, LevelShape.artRatio(LevelShape.Shape.POSTERS), 0f);
        assertEquals(1f, LevelShape.artRatio(LevelShape.Shape.COVERS), 0f);
    }

    @org.junit.Test public void namesWithoutPicturesAreTextNotEmptyPosters() throws Exception {
        java.util.List<org.json.JSONObject> genres = new java.util.ArrayList<>();
        java.util.List<String> kinds = new java.util.ArrayList<>();
        for (String g : new String[] { "Action", "Adventure", "Animation", "Biography" }) {
            genres.add(new org.json.JSONObject().put("id", "c:plex:library/sections/6/all?genre=" + g).put("title", g)
                    .put("artShape", "tall").put("kind", "library-movies").put("browsable", true));
            kinds.add("library-movies");
        }
        org.junit.Assert.assertEquals(LevelShape.Shape.TEXT, LevelShape.of(genres, kinds));
        for (org.json.JSONObject g : genres) g.put("artUrl", "/art/" + g.optString("title") + ".jpg");
        org.junit.Assert.assertEquals("with their pictures they are posters", LevelShape.Shape.POSTERS, LevelShape.of(genres, kinds));
    }

    @Test public void aTalksShelfOfConferencesWithCoversIsCoversAndSpeakersWithoutPicturesAreText() throws Exception {
        List<JSONObject> series = new ArrayList<>();
        for (int i = 0; i < 6; i++) series.add(row("c:plex:" + i, "https://h/" + i));
        assertEquals(LevelShape.Shape.COVERS, LevelShape.of(series, kinds(6, "speaker")));
        List<JSONObject> speakers = new ArrayList<>();
        for (int i = 0; i < 6; i++) speakers.add(row("c:plex:" + i, null));
        assertEquals(LevelShape.Shape.TEXT, LevelShape.of(speakers, kinds(6, "speaker")));
    }

    @Test public void playableRowsSharingOnePictureAreAnAlbum() throws Exception {
        List<JSONObject> talks = new ArrayList<>();
        for (int i = 0; i < 5; i++) talks.add(row("p:plex:" + i, "https://h/conference"));
        talks.add(row("m:50|plex:1", null));
        assertEquals("https://h/conference", LevelShape.albumArt(talks));
        List<JSONObject> mixed = new ArrayList<>(talks);
        mixed.add(row("p:plex:9", "https://h/other"));
        assertEquals(null, LevelShape.albumArt(mixed));
        List<JSONObject> folders = new ArrayList<>();
        for (int i = 0; i < 5; i++) folders.add(row("c:plex:" + i, "https://h/same"));
        assertEquals(null, LevelShape.albumArt(folders));
        assertEquals(null, LevelShape.albumArt(List.of(row("p:plex:1", "https://h/one"))));
    }
}
