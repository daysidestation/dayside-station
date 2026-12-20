package dev.daysidestation.dayside.cap.nfctap.shell;

import android.nfc.Tag;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import java.util.function.Function;

/** One foreground scan. All calls serialized off the UI thread. Only display data crosses here. */
public interface OtpScreen {
    AtomicReference<Function<BooleanSupplier, OtpScreen>> FACTORY = new AtomicReference<>();
    String supportStatus();
    String scan(Tag tag) throws Exception;
    List<String> owners() throws Exception;
    void program(int owner) throws Exception;
    /** Zero means active, positive means attempts remaining, -1 means uncertain. */
    int confirm(String code) throws Exception;
    void cancel();
}
