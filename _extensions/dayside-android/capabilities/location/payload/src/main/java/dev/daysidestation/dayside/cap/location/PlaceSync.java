package dev.daysidestation.dayside.cap.location;

import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.backend.Http;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.URLEncoder;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Supplier;

/**
 * Which fences the phone watches. In this phase: the household's home place, and only
 * when it has a geofence. GET /api/v1/location/places?user=<u> with the phone's device
 * credentials answers the places that apply to that user; the last answer and its ETag
 * are kept, so an unchanged list is a 304 and an unreachable home keeps the last fence.
 */
final class PlaceSync {
    static final String ROUTE = "/api/v1/location/places";
    /** The place id the home fence is registered under. */
    static final String HOME = "home";

    /** What one sync found. */
    static final class Fences {
        final JSONArray fences;
        final String etag;
        /** True when home answered (200 or 304); false when the last list was kept. */
        final boolean fresh;

        Fences(JSONArray fences, String etag, boolean fresh) {
            this.fences = fences;
            this.etag = etag;
            this.fresh = fresh;
        }
    }

    private final Backend backend;
    private final Http http;
    private final Supplier<String> token;

    PlaceSync(Backend backend, Http http, Supplier<String> token) {
        this.backend = backend;
        this.http = http;
        this.token = token;
    }

    /** The fences to register, given the last list and its ETag ("" for none). */
    Fences sync(JSONArray last, String lastEtag) {
        JSONArray kept = last == null ? new JSONArray() : last;
        String t = token.get();
        if (t == null || t.isEmpty() || backend.user().isEmpty()) return new Fences(kept, lastEtag, false);
        try {
            Backend.SiteUser pair = backend.siteUser();
            String url = pair.origin + Backend.checkedPath(ROUTE + "?user=" + URLEncoder.encode(pair.user, "UTF-8").replace("+", "%20"));
            Map<String, String> headers = new HashMap<>();
            headers.put("Authorization", "Bearer " + t);
            if (lastEtag != null && !lastEtag.isEmpty()) headers.put("If-None-Match", lastEtag);
            Http.Reply reply = http.get(url, headers);
            if (reply.status == 304) return new Fences(kept, lastEtag, true);
            if (reply.status != 200) return new Fences(kept, lastEtag, false);
            JSONObject body = new JSONObject(reply.body);
            String etag = body.optString("etag", reply.header("ETag") == null ? "" : reply.header("ETag"));
            return new Fences(homeFence(body.optJSONArray("places")), etag, true);
        } catch (IOException | JSONException | IllegalStateException | IllegalArgumentException unreachable) {
            return new Fences(kept, lastEtag, false);
        }
    }

    /** The home place as a fence ({id, lat, lng, radiusM}), when it has one; an empty list otherwise. Pure. */
    static JSONArray homeFence(JSONArray places) throws JSONException {
        JSONArray out = new JSONArray();
        if (places == null) return out;
        for (int i = 0; i < places.length(); i++) {
            JSONObject p = places.optJSONObject(i);
            if (p == null || !HOME.equals(p.optString("id")) || !p.optBoolean("geofence", false)) continue;
            double lat = p.optDouble("lat", Double.NaN), lng = p.optDouble("lng", Double.NaN);
            if (Double.isNaN(lat) || Double.isNaN(lng)) continue;
            out.put(new JSONObject().put("id", HOME).put("lat", lat).put("lng", lng)
                    .put("radiusM", Math.max(50, Math.min(2000, p.optDouble("radiusM", 100)))));
        }
        return out;
    }
}
