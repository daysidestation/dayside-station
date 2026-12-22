package dev.daysidestation.dayside.core.spi;

/**
 * Provided by `device-owner`: the one place the owner hold is set and every
 * {@link OwnerPolicyHolder} is released. lockdown's ownership transfer releases through it.
 */
public interface OwnerPolicyControl {
    /** Set the owner hold with this reason and release every holder. Null when all of it was done, else what failed. */
    String releaseAll(String why);

    /** Why the hold is set, or null when there is none. */
    String hold();
}
