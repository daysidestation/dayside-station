package dev.daysidestation.dayside.cap.nfctap;

import android.nfc.Tag;

/** Reprogrammable, but we have no verified identification or write protocol. */
final class ProtectimusSlimMiniProgrammer implements CardProgrammer {
    @Override public String supportStatus() {
        return "Protectimus Slim MINI programming is unavailable.";
    }

    @Override public Session detect(Tag tag) {
        return null;
    }
}
