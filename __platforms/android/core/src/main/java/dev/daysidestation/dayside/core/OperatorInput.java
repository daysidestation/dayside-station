package dev.daysidestation.dayside.core;

import java.util.concurrent.Callable;

/**
 * Tells the operator's touches, keys and notes (the control API's /debug routes) from a person's. They go the way a
 * person's do, on one thread from end to end, so whoever receives one can ask here whose it is.
 */
public final class OperatorInput {
    private static final ThreadLocal<Boolean> NOW = new ThreadLocal<>();

    private OperatorInput() { }

    public static <T> T by(Callable<T> work) throws Exception {
        NOW.set(true);
        try { return work.call(); } finally { NOW.remove(); }
    }

    /** What is being delivered on this thread now is the operator's. */
    public static boolean now() { return Boolean.TRUE.equals(NOW.get()); }
}
