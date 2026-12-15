package dev.daysidestation.dayside.shellkit;

import android.view.View;
import android.view.WindowInsets;

/**
 * A page's bottom row stays above the navigation bar (phone 389: Now playing's queue, speed, quality and cast icons
 * were cut off at the bottom). The page's root is padded by the part of it that lies under the bar: the real
 * navigation inset (WindowInsets systemBars bottom), measured against where the root ends on the screen. A window
 * already laid out above the bar gets nothing; one drawn behind it (edge to edge) gets the inset. The bar is never
 * made see-through over the icons.
 */
public final class NavClearance {
    private NavClearance() { }

    /** The padding the root needs: how far its bottom runs past the top of the navigation bar; 0 when it does not. */
    public static int pad(int rootBottomOnScreen, int screenHeight, int navInset) {
        if (navInset <= 0 || screenHeight <= 0) return 0;
        return Math.max(0, rootBottomOnScreen - (screenHeight - navInset));
    }

    /** Whether a row ending at {@code rowBottomOnScreen} is clear of the bar. */
    public static boolean clear(int rowBottomOnScreen, int screenHeight, int navInset) {
        return rowBottomOnScreen <= screenHeight - Math.max(0, navInset);
    }

    /** Keeps {@code root}'s bottom padding at {@code basePad} plus what lies under the bar, on every layout and inset change. */
    public static void apply(View root, int basePad) {
        final int[] inset = { 0 };
        final int[] at = new int[2];
        Runnable fit = () -> {
            View decor = root.getRootView();
            root.getLocationOnScreen(at);
            int want = basePad + pad(at[1] + root.getHeight(), decor.getHeight() + locationOf(decor), inset[0]);
            if (root.getPaddingBottom() != want) root.setPadding(root.getPaddingLeft(), root.getPaddingTop(), root.getPaddingRight(), want);
        };
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) inset[0] = insets.getInsets(WindowInsets.Type.navigationBars()).bottom;
            else inset[0] = insets.getSystemWindowInsetBottom();
            v.post(fit);
            return insets;
        });
        root.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> { if (b != ob || t != ot) v.post(fit); });
        root.requestApplyInsets();
    }

    private static int locationOf(View decor) {
        int[] d = new int[2];
        decor.getLocationOnScreen(d);
        return d[1];
    }
}
