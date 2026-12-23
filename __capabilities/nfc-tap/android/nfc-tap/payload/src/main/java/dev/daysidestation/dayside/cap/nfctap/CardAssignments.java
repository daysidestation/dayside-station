package dev.daysidestation.dayside.cap.nfctap;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.*;
import java.util.function.BooleanSupplier;
import org.json.JSONArray;
import org.json.JSONObject;

/** Metadata only. Every edit signs the card, revision and exact ordered selection together. */
final class CardAssignments {
    private final OtpEnrollment.Home home;
    private final OtpEnrollment.Prover prover;
    private final BooleanSupplier active;
    private final Map<String,String> revisions = new LinkedHashMap<>();
    private final Map<String,List<String>> assigned = new HashMap<>();
    private List<String> options = Collections.emptyList();

    CardAssignments(OtpEnrollment.Home home, OtpEnrollment.Prover prover, BooleanSupplier active) {
        this.home = home;
        this.prover = prover;
        this.active = active;
    }

    private static void require(boolean condition) throws IOException {
        if (!condition) throw new IOException();
    }

    private List<String> owners(JSONArray items) throws Exception {
        List<String> result = new ArrayList<>();
        for (int i=0; i<items.length(); i++) {
            JSONObject item = items.getJSONObject(i);
            String type = item.getString("type");
            String id = item.getString("id");
            require(type.matches("user|role") && id.matches("[a-zA-Z0-9_.:-]{1,128}"));
            require(!result.contains(type + ":" + id));
            result.add(type + ":" + id);
        }
        return Collections.unmodifiableList(result);
    }

    List<String> load() throws Exception {
        require(active.getAsBoolean());
        OtpEnrollment.Reply reply = home.post(new JSONObject().put("op","assignments"));
        require(reply.success());
        revisions.clear();
        assigned.clear();
        options = owners(reply.body.getJSONArray("owners"));
        JSONArray cards = reply.body.getJSONArray("cards");
        for (int i=0; i<cards.length(); i++) {
            JSONObject card = cards.getJSONObject(i);
            String id = card.getString("id");
            String revision = card.getString("revision");
            require(id.matches("[a-zA-Z0-9_.:-]{1,128}") && revision.matches("[A-Za-z0-9_-]{43}"));
            require(revisions.put(id,revision)==null);
            assigned.put(id,owners(card.getJSONArray("owners")));
        }
        return new ArrayList<>(revisions.keySet());
    }

    List<String> options() { return options; }
    List<String> current(String card) { return assigned.get(card); }

    void save(String card, List<String> selection) throws Exception {
        String revision = revisions.get(card);
        require(active.getAsBoolean() && revision != null && !selection.isEmpty()
                && options.containsAll(selection) && new HashSet<>(selection).size()==selection.size());
        JSONArray owners = new JSONArray(), pairs = new JSONArray();
        for (String value : selection) {
            String[] parts = value.split(":",2);
            require(parts[0].equals("user") || selection.size()==1);
            owners.put(new JSONObject().put("type",parts[0]).put("id",parts[1]));
            pairs.put(new JSONArray().put(parts[0]).put(parts[1]));
        }
        String requestId = UUID.randomUUID().toString();
        JSONObject body = new JSONObject().put("op","assign").put("cardId",card).put("owners",owners)
                .put("revision",revision).put("requestId",requestId);
        String input = new JSONArray().put(card).put(revision).put(pairs).toString();
        String digest = Base64.getUrlEncoder().withoutPadding().encodeToString(
                MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.UTF_8)));
        String subject = "assign:" + requestId + ":" + digest;
        OtpEnrollment.Reply first = home.post(body);
        JSONObject data = first.body;
        require(first.status==428 && Boolean.FALSE.equals(data.opt("ok")) && "CONFIRMATION_REQUIRED".equals(data.opt("code"))
                && "otp:assign".equals(data.opt("context")) && subject.equals(data.opt("subject")));
        JSONObject challenge = data.getJSONObject("challenge");
        Instant deadline = Instant.parse(challenge.getString("expiresAt"));
        require(active.getAsBoolean() && deadline.isAfter(Instant.now()));
        JSONObject proof = prover.prove("otp:assign",subject,"Change OTP card assignment",challenge);
        require(active.getAsBoolean() && proof!=null && proof.has("signature") && deadline.isAfter(Instant.now()));
        revisions.remove(card);
        require(home.post(body.put("proof",proof)).success());
    }
}
