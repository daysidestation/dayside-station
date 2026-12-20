package dev.daysidestation.dayside.cap.nfctap;

import android.nfc.Tag;
import java.io.IOException;

/** Return null unless the exact model and its programming protocol are positively verified. */
interface CardProgrammer {
    Session detect(Tag tag) throws IOException;

    /** One live connection. Never reconnect or substitute another card, even with the same UID. */
    interface Session {
        String model();
        boolean present();
        /** Fail on loss, incomplete write or missing acknowledgement. Never retain the buffer. */
        void write(char[] base32, String algorithm, int digits, int period) throws IOException;
        void close();
    }

    // Reprogrammable, but we have no verified identification or write protocol.
    CardProgrammer PROTECTIMUS_SLIM_MINI = tag -> null;
}
