package dev.daysidestation.dayside.cap.nfctap;

import dev.daysidestation.dayside.core.backend.Http;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation;

import java.io.File;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

/** Test doubles: a backend that answers from a script, and an identity provider. */
final class Fakes {
    private Fakes() { }

    static final class Call {
        final String url;
        final String body;
        final Map<String, String> headers;

        Call(String url, String body, Map<String, String> headers) {
            this.url = url;
            this.body = body;
            this.headers = headers;
        }
    }

    /** Each POST takes the next scripted reply; a null entry throws IOException (not reached). */
    static final class ScriptedHttp implements Http {
        final Deque<Reply> replies = new ArrayDeque<>();
        final List<Call> calls = new ArrayList<>();

        ScriptedHttp then(int status, String body) {
            replies.add(new Reply(status, body));
            return this;
        }

        ScriptedHttp thenUnreachable() {
            replies.add(new Reply(-1, null));
            return this;
        }

        @Override public Reply postJson(String url, String json, Map<String, String> headers) throws IOException {
            calls.add(new Call(url, json, new HashMap<>(headers)));
            Reply r = replies.poll();
            if (r == null || r.status == -1) throw new Http.NotSentException(new IOException("no route"));
            return r;
        }

        @Override public Reply postJson(String url, String json) throws IOException { return postJson(url, json, new HashMap<>()); }

        @Override public Reply get(String url) throws IOException { throw new IOException("no GET here"); }

        @Override public Reply postFile(String url, String contentType, File file, Map<String, String> headers) throws IOException {
            throw new IOException("no uploads here");
        }
    }

    /** An identity provider that answers each confirm with the next scripted result. */
    static final class Identity implements IdentityConfirmation {
        final Deque<Result> results = new ArrayDeque<>();
        final List<Request> requests = new ArrayList<>();
        Status strong = Status.CONFIRMED;
        String keyId = "bio-1";
        String reason = NONE_ENROLLED;

        @Override public void confirm(Request request, Consumer<Result> done) {
            requests.add(request);
            Result r = results.poll();
            done.accept(r == null ? Result.of(Status.CANCELLED, null, null, null) : r);
        }

        @Override public Status availability(Strength strength) { return strength == Strength.STRONG ? strong : Status.CONFIRMED; }

        @Override public String unavailableReason(Strength strength) { return strong == Status.CONFIRMED ? null : reason; }

        @Override public String keyId(Strength strength) { return keyId; }
    }
}
