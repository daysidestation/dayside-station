package dev.daysidestation.dayside.cap.lockdown.shell;

import android.graphics.Color;
import android.service.dreams.DreamService;
import android.view.View;

/**
 * A screensaver that shows nothing and ends at once. A Portal starts a screensaver each time
 * it sleeps, even with screensavers switched off, and goes back to Meta's when the chosen one
 * is missing. While this one is chosen, Meta's never starts and a wake shows the kiosk.
 */
public final class NoScreensaver extends DreamService {
    @Override public void onAttachedToWindow() {
        super.onAttachedToWindow();
        setInteractive(false);
        setFullscreen(true);
        View black = new View(this);
        black.setBackgroundColor(Color.BLACK);
        setContentView(black);
    }

    @Override public void onDreamingStarted() {
        super.onDreamingStarted();
        finish();
    }
}
