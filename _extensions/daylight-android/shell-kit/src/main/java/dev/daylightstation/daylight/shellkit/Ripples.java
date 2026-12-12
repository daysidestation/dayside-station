package dev.daylightstation.daylight.shellkit;

/**
 * Touch ripples are bounded (owner, phone 392): every {@link DaylightTheme#pressable} ripple has a mask, so a
 * row's press and long press tint the row and nothing past it. Pure: the choice of mask, and the tint's alpha.
 */
public final class Ripples {
    private Ripples() { }

    /** The pressed tint's alpha: about 12 % (0x1F of 0xFF), Material's pressed state layer. */
    public static final int PRESSED_ALPHA = 0x1F;
    /** The mask is a copy of the fill's own shape (its rounded corners), in white. */
    public static final String SHAPE = "shape";
    /** The mask is the view's whole rectangle: a null fill, a plain colour, anything not a shape. */
    public static final String RECT = "rect";

    /** Which mask a fill gets; never none, so the ripple is never unbounded. */
    public static String maskFor(boolean fillIsShape, boolean copyable) {
        return fillIsShape && copyable ? SHAPE : RECT;
    }
}
