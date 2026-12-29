package dev.daysidestation.dayside.cap.mediaservice.shell;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * A magazine's pages as this phone shows them while a screen has it open: each page's shape and picture, its
 * articles, and which pages share the screen. The grouping is the screen's own (pageLayout.js, groupPages), so a
 * swipe here lands on the pair the screen lands on. Pure.
 */
final class PageBook {
    static final class Page {
        final String url, thumbnail;
        final float aspect;
        Page(String url, String thumbnail, float aspect) { this.url = url; this.thumbnail = thumbnail; this.aspect = aspect; }
        /** The picture at least this wide. */
        String at(int width) { return url + (url.indexOf('?') < 0 ? "?" : "&") + "w=" + width; }
    }

    static final class Article {
        final String title;
        final int page;
        Article(String title, int page) { this.title = title; this.page = page; }
    }

    /** A page the manifest gives no size for. */
    private static final float USUAL = 0.7f;

    final String contentId, title;
    final boolean rtl;
    final List<Page> pages = new ArrayList<>();
    final List<Article> contents = new ArrayList<>();

    private PageBook(String contentId, String title, boolean rtl) { this.contentId = contentId; this.title = title; this.rtl = rtl; }

    /** The payload's answer to "document-pages"; null when there are no page pictures to show. */
    static PageBook parse(String contentId, JSONObject o) {
        JSONArray list = o == null ? null : o.optJSONArray("pages");
        if (list == null || list.length() == 0) return null;
        PageBook book = new PageBook(contentId, o.optString("title", ""), "rtl".equals(o.optString("readingDirection", "")));
        for (int i = 0; i < list.length(); i++) {
            JSONObject p = list.optJSONObject(i);
            String url = p == null ? "" : p.optString("url", "");
            if (url.isEmpty()) return null;
            double w = p.optDouble("width", 0), h = p.optDouble("height", 0);
            book.pages.add(new Page(url, p.optString("thumbnail", url), w > 0 && h > 0 ? (float) (w / h) : USUAL));
        }
        JSONArray articles = o.optJSONArray("contents");
        for (int i = 0; articles != null && i < articles.length(); i++) {
            JSONObject a = articles.optJSONObject(i);
            String name = a == null ? "" : a.optString("title", "").trim();
            int page = a == null ? 0 : a.optInt("page", 0);
            if (!name.isEmpty() && page >= 1 && page <= book.pages.size()) book.contents.add(new Article(name, page));
        }
        return book;
    }

    Page page(int number) { return pages.get(number - 1); }

    /** The pages that appear together, as {first, last}: with two columns the cover and a page wider than tall stand alone. */
    List<int[]> groups(boolean pairs) {
        List<int[]> out = new ArrayList<>();
        int[] open = null;
        for (int n = 1; n <= pages.size(); n++) {
            if (!pairs || n == 1 || page(n).aspect > 1f) { open = null; out.add(new int[] { n, n }); continue; }
            if (open != null) { open[1] = n; open = null; continue; }
            open = new int[] { n, n };
            out.add(open);
        }
        return out;
    }

    static int groupOf(List<int[]> groups, int page) {
        for (int i = 0; i < groups.size(); i++) if (page >= groups.get(i)[0] && page <= groups.get(i)[1]) return i;
        return Math.max(0, Math.min(groups.size() - 1, page < 1 ? 0 : groups.size() - 1));
    }

    /** Width over height of the pages of a group, side by side at one height. */
    float aspect(int[] group) {
        float sum = 0;
        for (int n = group[0]; n <= group[1]; n++) sum += page(n).aspect;
        return sum;
    }

    static String numbers(int[] group) { return group[1] > group[0] ? group[0] + "\u2013" + group[1] : String.valueOf(group[0]); }

    /** "Pages 48–49 of 100". */
    String said(int[] group) { return (group[1] > group[0] ? "Pages " : "Page ") + numbers(group) + " of " + pages.size(); }
}
