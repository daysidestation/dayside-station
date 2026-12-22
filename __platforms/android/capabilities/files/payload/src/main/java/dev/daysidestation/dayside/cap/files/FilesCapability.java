package dev.daysidestation.dayside.cap.files;

import dev.daysidestation.dayside.core.Capability;
import dev.daysidestation.dayside.core.CoreContext;
import dev.daysidestation.dayside.core.Replies;
import dev.daysidestation.dayside.core.Router;
import dev.daysidestation.dayside.core.SettingsRegistry;
import dev.daysidestation.dayside.core.SettingsRegistry.Type;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Locale;

/**
 * Read-only file sharing for the backend: list a folder, read a file, and only under the
 * folders files.roots names. Nothing here writes, deletes or renames. Every route is behind
 * the device token like the rest of the control API, and none is offered to the page.
 */
public final class FilesCapability implements Capability {
    /** The largest file /files/read returns; the response is held in memory. */
    static final long MAX_READ_BYTES = 32L * 1024 * 1024;

    private CoreContext core;

    @Override public String name() { return "files"; }

    private SharedFolders folders() {
        Object v = core.settings().get("files.roots");
        return SharedFolders.parse(v == null ? "" : String.valueOf(v));
    }

    @Override public void register(CoreContext core) {
        this.core = core;
        SettingsRegistry s = core.settings();
        // Absolute folders, comma separated. Empty shares nothing.
        s.declare("files.roots", Type.STRING, "");
        Router router = core.router();

        router.route("GET", "/files/roots", req -> {
            JSONArray roots = new JSONArray();
            for (String r : folders().roots()) roots.put(r);
            return Router.Response.json(200, Replies.ok().put("roots", roots));
        });

        router.route("GET", "/files/list", req -> {
            String path = Replies.strParam(req, "path", null);
            File dir = folders().resolve(path);
            if (dir == null) return Router.Response.error(403, "outside_roots", "path", path);
            if (!dir.exists()) return Router.Response.error(404, "not_found", "path", path);
            if (!dir.isDirectory()) return Router.Response.error(400, "not_a_folder", "path", path);
            File[] children = dir.listFiles();
            if (children == null) return Router.Response.error(403, "not_readable", "path", path);
            Arrays.sort(children, Comparator.comparing(File::getName));
            JSONArray entries = new JSONArray();
            for (File f : children) {
                entries.put(new JSONObject()
                        .put("name", f.getName())
                        .put("dir", f.isDirectory())
                        .put("size", f.isDirectory() ? 0 : f.length())
                        .put("modifiedMs", f.lastModified()));
            }
            return Router.Response.json(200, Replies.ok().put("path", dir.getPath()).put("entries", entries));
        });

        router.route("GET", "/files/read", req -> {
            String path = Replies.strParam(req, "path", null);
            File file = folders().resolve(path);
            if (file == null) return Router.Response.error(403, "outside_roots", "path", path);
            if (!file.exists()) return Router.Response.error(404, "not_found", "path", path);
            if (file.isDirectory()) return Router.Response.error(400, "is_a_folder", "path", path);
            if (file.length() > MAX_READ_BYTES) return Router.Response.error(413, "too_large", "path", path);
            byte[] bytes;
            try { bytes = readAll(file); } catch (IOException e) {
                return Router.Response.error(403, "not_readable", "message", e.getMessage());
            }
            return new Router.Response(200, contentType(file.getName()), bytes)
                    .withHeader("Last-Modified-Ms", String.valueOf(file.lastModified()));
        });
    }

    static byte[] readAll(File file) throws IOException {
        byte[] out = new byte[(int) file.length()];
        try (InputStream in = new FileInputStream(file)) {
            int off = 0;
            while (off < out.length) {
                int n = in.read(out, off, out.length - off);
                if (n < 0) break;
                off += n;
            }
            return off == out.length ? out : Arrays.copyOf(out, off);
        }
    }

    static String contentType(String name) {
        String n = name.toLowerCase(Locale.ROOT);
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".webp")) return "image/webp";
        if (n.endsWith(".gif")) return "image/gif";
        if (n.endsWith(".json") || n.endsWith(".lpl")) return "application/json";
        if (n.endsWith(".txt") || n.endsWith(".cfg") || n.endsWith(".log")) return "text/plain; charset=utf-8";
        return "application/octet-stream";
    }

    @Override public void start() { }
    @Override public void stop() { }
}
