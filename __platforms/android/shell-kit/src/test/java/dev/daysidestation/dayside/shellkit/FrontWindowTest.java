package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;

import android.app.Activity;
import org.junit.After;
import org.junit.Test;

/** A build with no native home finds its front window too. */
public class FrontWindowTest {
    private final Activity page = new Activity(), next = new Activity();

    @After public void none() { UiTelemetry.leftFront(page); UiTelemetry.leftFront(next); }

    @Test public void theScreenThatSaysItIsInFrontIsFound() {
        assertNull(UiTelemetry.frontWindow());
        UiTelemetry.inFront(page);
        assertSame(page, UiTelemetry.frontWindow());
        UiTelemetry.leftFront(page);
        assertNull(UiTelemetry.frontWindow());
    }

    @Test public void aScreenThatLeavesLateDoesNotTakeTheNextOneAway() {
        UiTelemetry.inFront(page);
        UiTelemetry.inFront(next);
        UiTelemetry.leftFront(page);
        assertSame(next, UiTelemetry.frontWindow());
    }
}
