package dev.daysidestation.dayside.cap.biometric;

import dev.daysidestation.dayside.core.backend.Http;

import java.io.File;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Test doubles: a Keystore in memory and a backend that answers from a script. */
final class Fakes {
    private Fakes() { }

    static final class MemoryKeys implements Keys {
        final Set<String> present = new HashSet<>();
        final Set<String> ended = new HashSet<>();
        final Map<String, byte[]> lastChallenge = new HashMap<>();
        final Map<String, Asks> asked = new HashMap<>();
        boolean failSign;

        @Override public boolean exists(String alias) { return present.contains(alias); }

        @Override public Generated generate(String alias, Asks asks, byte[] challenge) {
            asked.put(alias, asks);
            present.add(alias);
            ended.remove(alias);
            lastChallenge.put(alias, challenge);
            return new Generated(("spki:" + alias).getBytes(), Arrays.asList("leaf".getBytes(), "root".getBytes()));
        }

        @Override public byte[] sign(String alias, byte[] data) throws Exception {
            if (failSign) throw new java.security.SignatureException("refused");
            return ("sig:" + alias + ":" + new String(data)).getBytes();
        }

        @Override public boolean invalidated(String alias) { return ended.contains(alias); }

        @Override public void delete(String alias) { present.remove(alias); }
    }

    static final class Call {
        final String method;
        final String url;
        final String body;
        final Map<String, String> headers;

        Call(String method, String url, String body, Map<String, String> headers) {
            this.method = method;
            this.url = url;
            this.body = body;
            this.headers = headers;
        }
    }

    static final class ScriptedHttp implements Http {
        final List<Call> calls = new ArrayList<>();
        final Deque<Object> replies = new ArrayDeque<>();

        ScriptedHttp reply(int status, String body) {
            replies.add(new Reply(status, body));
            return this;
        }

        ScriptedHttp unreachable() {
            replies.add(new IOException("no route"));
            return this;
        }

        private Reply next() throws IOException {
            Object r = replies.poll();
            if (r == null) throw new AssertionError("no reply scripted");
            if (r instanceof IOException) throw (IOException) r;
            return (Reply) r;
        }

        @Override public Reply get(String url) throws IOException { return get(url, new HashMap<>()); }

        @Override public Reply get(String url, Map<String, String> headers) throws IOException {
            calls.add(new Call("GET", url, null, headers));
            return next();
        }

        @Override public Reply postJson(String url, String json) throws IOException { return postJson(url, json, new HashMap<>()); }

        @Override public Reply postJson(String url, String json, Map<String, String> headers) throws IOException {
            calls.add(new Call("POST", url, json, headers));
            return next();
        }

        @Override public Reply postFile(String url, String contentType, File file, Map<String, String> headers) {
            throw new AssertionError("no uploads");
        }
    }

    static KeyState state() throws IOException {
        File dir = java.nio.file.Files.createTempDirectory("biometric").toFile();
        dir.deleteOnExit();
        return new KeyState(new File(dir, "device-trust.json"));
    }
}
