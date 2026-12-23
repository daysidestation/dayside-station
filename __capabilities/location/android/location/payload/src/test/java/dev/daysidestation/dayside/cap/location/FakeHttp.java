package dev.daysidestation.dayside.cap.location;

import dev.daysidestation.dayside.core.backend.Http;

import java.io.File;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Answers queued replies in order and records every request. */
final class FakeHttp implements Http {
    static final class Call {
        final String method, url, body;
        final Map<String, String> headers;
        Call(String method, String url, String body, Map<String, String> headers) {
            this.method = method; this.url = url; this.body = body;
            this.headers = headers == null ? new HashMap<>() : new HashMap<>(headers);
        }
    }

    final List<Call> calls = new ArrayList<>();
    final Deque<Object> posts = new ArrayDeque<>();
    final Deque<Object> gets = new ArrayDeque<>();
    /** Runs at each POST, before its reply: what the person does while a batch is on its way. */
    Runnable onPost = () -> { };

    FakeHttp post(int status, String body) { posts.add(new Reply(status, body)); return this; }
    FakeHttp postFails(IOException e) { posts.add(e); return this; }
    FakeHttp get(int status, String body) { gets.add(new Reply(status, body)); return this; }

    List<Call> posts() {
        List<Call> out = new ArrayList<>();
        for (Call c : calls) if (c.method.equals("POST")) out.add(c);
        return out;
    }

    private Reply next(Deque<Object> q) throws IOException {
        Object o = q.poll();
        if (o == null) throw new NotSentException(new IOException("no reply queued"));
        if (o instanceof IOException) throw (IOException) o;
        return (Reply) o;
    }

    @Override public Reply get(String url) throws IOException { return get(url, null); }
    @Override public Reply get(String url, Map<String, String> headers) throws IOException {
        calls.add(new Call("GET", url, null, headers));
        return next(gets);
    }
    @Override public Reply postJson(String url, String json) throws IOException { return postJson(url, json, null); }
    @Override public Reply postJson(String url, String json, Map<String, String> headers) throws IOException {
        calls.add(new Call("POST", url, json, headers));
        onPost.run();
        return next(posts);
    }
    @Override public Reply postFile(String url, String contentType, File file, Map<String, String> headers) throws IOException {
        throw new IOException("not used");
    }
}
