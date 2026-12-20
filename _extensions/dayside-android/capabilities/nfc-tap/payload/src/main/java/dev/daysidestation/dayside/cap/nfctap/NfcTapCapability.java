package dev.daysidestation.dayside.cap.nfctap;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.core.Capability;
import dev.daysidestation.dayside.core.CoreContext;
import dev.daysidestation.dayside.core.ProofStatement;
import dev.daysidestation.dayside.core.SpecialPermissions;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.backend.BackendHttp;
import dev.daysidestation.dayside.core.backend.Http;
import dev.daysidestation.dayside.core.spi.AttentionNotices;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation;
import dev.daysidestation.dayside.core.spi.LocalNotices;

import org.json.JSONObject;

import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import dev.daysidestation.dayside.cap.nfctap.shell.OtpScreen;

/**
 * The phone as a reader of the household's stickers. The shell's TapActivity hands each
 * tap to the port `nfc`; TapFlow applies nfc.whenLocked (LockPolicy) and TapClient posts
 * it home. Home's card is shown at its attention level through push-receiver's
 * AttentionNotices, or as a plain notice where that is absent. A sticker that needs a
 * fingerprint is signed through biometric's IdentityConfirmation. Both are found at tap
 * time, so the order capabilities start in does not matter.
 */
public final class NfcTapCapability implements Capability {
    static final String PORT = "nfc";
    static final String NOTE = "NFC";
    static final String NOTICE_ID = "nfc-tap";
    /** The special permission whose switch (feature.nfc.on) turns taps off. */
    static final String SWITCH = "nfc";

    private CoreContext core;
    private Http http;
    private TapFlow flow;
    private final PayloadPort port = PayloadPort.named(PORT);
    private final PayloadPort.Handler onCall = request -> flow.handle(request);

    public NfcTapCapability() { }

    @Override public String name() { return "nfc-tap"; }

    @Override public void register(CoreContext core) {
        this.core = core;
        LockPolicy.declare(core.settings());
    }

    @Override public void start() {
        Backend backend = Backend.from(core);
        if (http == null) http = new BackendHttp(backend::deviceHeader);
        TapClient client = new TapClient(http, backend::url, () -> fleetId(backend), this::inboxToken,
                ProofStatement::signedAtNow, line -> core.shell().note(NOTE, line));
        flow = new TapFlow(client,
                () -> SpecialPermissions.switchedOn(core.settings(), SWITCH),
                () -> core.services().find(IdentityConfirmation.class),
                () -> (String) core.settings().get(LockPolicy.SETTING),
                () -> fleetId(backend),
                () -> UUID.randomUUID().toString(),
                ProofStatement::signedAtNow,
                this::show,
                line -> core.shell().note(NOTE, line));
        port.attach(onCall);
        try {
            attachOtp(backend);
        } catch (NoClassDefFoundError olderShell) {
            // A payload update can precede installation of the OTP screen.
        }
    }

    private Function<BooleanSupplier, OtpScreen> otpFactory;

    private void attachOtp(Backend backend) {
        otpFactory = active -> {
            // Pin this session to one home. Read credentials only after positive detection.
            OtpEnrollment.Home home = new OtpEnrollment.Home() {
                private OtpHttp client;
                public OtpEnrollment.Reply post(JSONObject body) throws Exception {
                    if (client == null) {
                        String device = fleetId(backend);
                        client = new OtpHttp(backend.url("/api/v1/device/" + device + "/otp/enroll"), device, inboxToken());
                    }
                    return client.post(body);
                }
            };
            return new OtpEnrollment(home, flow::prove,
                    () -> active.getAsBoolean() && OtpScreen.FACTORY.get() == otpFactory
                            && SpecialPermissions.switchedOn(core.settings(), SWITCH),
                    CardProgrammer.PROTECTIMUS_SLIM_MINI);
        };
        OtpScreen.FACTORY.set(otpFactory);
    }

    @Override public void stop() {
        port.detach(onCall);
        if (otpFactory != null) OtpScreen.FACTORY.compareAndSet(otpFactory, null);
    }

    /** Home's card: at its attention level where push-receiver is there, else a plain notice. */
    private void show(JSONObject response) {
        if (response == null) return;
        String title = response.optString("title", "");
        if (title.isEmpty()) return;
        String body = response.isNull("body") ? null : response.optString("body", null);
        AttentionNotices attention = core.services().find(AttentionNotices.class);
        if (attention != null) {
            AttentionNotices.Notice n = new AttentionNotices.Notice();
            n.id = NOTICE_ID;
            n.title = title;
            n.body = body;
            n.attention = response.optString("attention", "heads-up");
            n.vibration = response.optString("vibration", "none");
            n.timeoutSec = response.optInt("timeoutSec", 0);
            if (attention.show(n)) return;
        }
        LocalNotices notices = core.services().find(LocalNotices.class);
        if (notices == null) return;
        try {
            notices.post(NOTICE_ID, LocalNotices.GENERAL, title, body == null ? "" : body, "");
        } catch (IllegalArgumentException refused) {
            core.shell().note(NOTE, "tap card not shown: " + refused.getMessage());
        }
    }

    private static String fleetId(Backend backend) {
        String header = backend.deviceHeader();
        int colon = header.indexOf(':');
        return colon < 0 ? header : header.substring(colon + 1);
    }

    private String inboxToken() {
        return Backend.phoneCredential(core);
    }
}
