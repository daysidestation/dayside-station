package dev.daysidestation.dayside.cap.mediaservice;

import dev.daysidestation.dayside.core.backend.Http;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.function.Function;
import java.util.regex.Pattern;

/**
 * The pages of a magazine as home's reader gets them (its manifest), for the phone to show the pages itself:
 * {title, readingDirection, pages:[{url, thumbnail, width, height}], contents:[{title, page}]}, every address whole.
 * A document with no page pictures (a book of flowing text, a PDF) answers no pages.
 */
final class DocumentPages {
    private static final Pattern CONTENT = Pattern.compile("([a-z][a-z0-9-]{0,31}):([A-Za-z0-9_-]{1,64})");

    private DocumentPages() { }

    static JSONObject read(Http http, Function<String, String> url, String contentId) throws Exception {
        java.util.regex.Matcher id = CONTENT.matcher(contentId == null ? "" : contentId);
        if (!id.matches()) throw new IllegalArgumentException("contentId");
        Http.Reply r = http.get(url.apply("/api/v1/content/manifest/" + id.group(1) + "/" + id.group(2)));
        if (r.status == 404) return new JSONObject().put("pages", new JSONArray());
        if (r.status != 200) throw new MediaApi.Refused("manifest", r.status);
        return of(new JSONObject(r.body), url);
    }

    static JSONObject of(JSONObject manifest, Function<String, String> url) throws Exception {
        JSONArray pages = new JSONArray(), said = manifest.optJSONArray("pages");
        for (int i = 0; said != null && i < said.length(); i++) {
            JSONObject p = said.getJSONObject(i);
            String at = whole(p.optString("url", ""), url);
            if (at == null) return new JSONObject().put("pages", new JSONArray());
            String small = whole(p.optString("thumbnail", ""), url);
            pages.put(new JSONObject().put("url", at).put("thumbnail", small == null ? at : small)
                    .put("width", p.optDouble("width", 0)).put("height", p.optDouble("height", 0)));
        }
        JSONArray contents = new JSONArray(), articles = manifest.optJSONArray("contents");
        for (int i = 0; articles != null && i < articles.length(); i++) {
            JSONObject a = articles.getJSONObject(i);
            contents.put(new JSONObject().put("title", a.optString("title", "")).put("page", a.optInt("page", 0)));
        }
        String series = manifest.isNull("series") ? "" : manifest.optString("series", "").trim(), title = manifest.optString("title", "").trim();
        return new JSONObject().put("title", series.isEmpty() || title.contains(series) ? title : series + ", " + title)
                .put("readingDirection", manifest.optString("readingDirection", "ltr")).put("pages", pages).put("contents", contents);
    }

    /** Home's own path made whole; null for anything else, so no page sends the phone elsewhere. */
    private static String whole(String path, Function<String, String> url) {
        return path.startsWith("/") && !path.startsWith("//") ? url.apply(path) : null;
    }
}
