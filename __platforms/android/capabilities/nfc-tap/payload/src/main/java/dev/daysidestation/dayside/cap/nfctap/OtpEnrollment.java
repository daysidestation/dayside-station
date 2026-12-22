package dev.daysidestation.dayside.cap.nfctap;

import android.nfc.Tag;
import dev.daysidestation.dayside.cap.nfctap.shell.OtpScreen;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.function.BooleanSupplier;

final class OtpEnrollment implements OtpScreen {
    interface Home { Reply post(JSONObject body) throws Exception; }
    interface Prover { JSONObject prove(String context, String subject, String reason, JSONObject challenge) throws Exception; }
    static class Reply {
        final int status;
        final JSONObject body;
        Reply(int status, JSONObject body) { this.status = status; this.body = body; }
        boolean success() { return status == 200 && Boolean.TRUE.equals(body.opt("ok")); }
    }

    private final CardAssignments assignments;
    private final Home home;
    private final Prover prover;
    private final BooleanSupplier active;
    private final CardProgrammer programmer;
    private final List<JSONObject> choices = new ArrayList<>();
    private CardProgrammer.Session card;
    private boolean scanned, started, programmed;
    private String pending;
    private Instant expiry;
    private int attempts = 3;

    OtpEnrollment(Home home, Prover prover, BooleanSupplier active, CardProgrammer programmer) {
        assignments = new CardAssignments(home, prover, active);
        this.home = home;
        this.prover = prover;
        this.active = active;
        this.programmer = programmer;
    }

    private static void require(boolean ok) throws IOException {
        if (!ok) throw new IOException();
    }

    private void checkCard() throws IOException {
        require(active.getAsBoolean() && card != null && card.present());
    }

    public String supportStatus() { return programmer.supportStatus(); }

    public List<String> cards() throws Exception { return assignments.load(); }
    public List<String> choices() { return assignments.options(); }
    public List<String> current(String card) { return assignments.current(card); }
    public void assign(String card, List<String> owners) throws Exception { assignments.save(card, owners); }

    public String scan(Tag tag) throws Exception {
        require(!scanned && active.getAsBoolean());
        scanned = true;
        card = programmer.detect(tag);
        if (card == null) return null;
        checkCard();
        return card.model();
    }

    public List<String> owners() throws Exception {
        checkCard();
        require(choices.isEmpty() && !started);
        Reply reply = home.post(new JSONObject().put("op", "options"));
        require(reply.success());
        JSONArray owners = reply.body.getJSONArray("owners");
        List<String> labels = new ArrayList<>();
        for (int i = 0; i < owners.length(); i++) {
            JSONObject owner = owners.getJSONObject(i);
            String type = owner.getString("type");
            String id = owner.getString("id");
            require(type.matches("user|role") && id.matches("[a-zA-Z0-9_.:-]{1,128}"));
            choices.add(new JSONObject().put("type", type).put("id", id));
            labels.add(type + " · " + id);
        }
        require(!labels.isEmpty());
        return labels;
    }

    public void program(int index) throws Exception {
        require(!started);
        started = true;
        try {
            checkCard();
            JSONObject owner = choices.get(index);
            String requestId = UUID.randomUUID().toString();
            String subject = "issue:" + owner.getString("type") + ":" + owner.getString("id") + ":" + requestId;
            String context = "otp:enroll";
            JSONObject request = new JSONObject().put("op", "issue").put("owner", owner).put("requestId", requestId);
            Reply first = home.post(request);
            JSONObject body = first.body;
            require(first.status == 428 && Boolean.FALSE.equals(body.opt("ok"))
                    && "CONFIRMATION_REQUIRED".equals(body.opt("code"))
                    && context.equals(body.opt("context")) && subject.equals(body.opt("subject")));
            JSONObject challenge = body.getJSONObject("challenge");
            Instant deadline = Instant.parse(challenge.getString("expiresAt"));
            for (String key : new String[]{"id", "nonce"}) {
                require(challenge.opt(key) instanceof String && challenge.getString(key).matches("[!-~]{1,200}"));
            }
            checkCard();
            require(deadline.isAfter(Instant.now()));
            JSONObject proof = prover.prove(context, subject, "Program OTP card for " + owner.getString("type")
                    + " " + owner.getString("id"), challenge);
            require(proof != null && proof.has("signature") && deadline.isAfter(Instant.now()));
            checkCard();
            Reply issued = home.post(request.put("proof", proof));
            require(issued.success());
            JSONObject data = issued.body;
            String id = data.getString("enrollmentId");
            require(UUID.fromString(id).toString().equalsIgnoreCase(id));
            pending = id;
            expiry = Instant.parse(data.getString("expiresAt"));
            require("SHA1".equals(data.opt("algorithm")) && Integer.valueOf(6).equals(data.opt("digits"))
                    && Integer.valueOf(30).equals(data.opt("period")) && data.getString("secret").matches("[A-Z2-7]{32}"));
            char[] seed = data.getString("secret").toCharArray();
            data.remove("secret");
            try {
                checkCard();
                require(expiry.isAfter(Instant.now()));
                card.write(seed, "SHA1", 6, 30);
                checkCard();
                programmed = true;
            } finally {
                Arrays.fill(seed, '\0');
            }
        } finally {
            if (!programmed) cancel();
            else closeCard();
        }
    }

    public int confirm(String code) throws Exception {
        require(programmed && pending != null && active.getAsBoolean() && expiry.isAfter(Instant.now())
                && code.matches("[0-9]{6}"));
        Reply reply;
        try {
            reply = home.post(new JSONObject().put("op", "confirm").put("enrollmentId", pending).put("code", code));
        } catch (Exception lost) {
            cancel();
            return -1;
        }
        if (reply.success()) {
            pending = null;
            return 0;
        }
        if (reply.status == 422 && "WRONG_CODE".equals(reply.body.opt("code"))
                && --attempts > 0 && reply.body.optInt("attemptsRemaining", -1) == attempts) return attempts;
        cancel();
        if (reply.status >= 500 || reply.status == 200) return -1;
        throw new IOException();
    }

    private void closeCard() {
        if (card != null) card.close();
        card = null;
    }

    public void cancel() {
        started = true;
        closeCard();
        if (pending == null) return;
        String id = pending;
        pending = null;
        try { home.post(new JSONObject().put("op", "cancel").put("enrollmentId", id)); }
        catch (Exception ignored) { /* Server expires pending keys. */ }
    }
}
