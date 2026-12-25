package dev.daysidestation.dayside.shellkit;

import android.app.Activity;
import android.app.Application;
import android.content.Context;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

/**
 * One plain page over every window of the app while the household has this device marked
 * lost. It takes every touch and hides what is under it from screen readers and from the
 * recent-apps picture. Main thread only.
 */
public final class LostCover {
    private static final int SECURE = android.view.WindowManager.LayoutParams.FLAG_SECURE;
    private static boolean registered;
    private static boolean lost;

    private LostCover() { }

    public static void show(Context context, boolean nowLost) {
        lost = nowLost;
        Context app = context.getApplicationContext();
        if (!registered && app instanceof Application) {
            ((Application) app).registerActivityLifecycleCallbacks(CALLBACKS);
            registered = true;
        }
        Activity front = AppVisibility.front(context);
        if (front != null) apply(front);
    }

    /** Also takes the cover off a window that was behind when the device was found. */
    private static void apply(Activity activity) {
        ViewGroup window = (ViewGroup) activity.getWindow().getDecorView();
        View cover = window.findViewById(R.id.dayside_lost_cover);
        if (lost == (cover != null)) return;
        if (lost) {
            for (int i = 0; i < window.getChildCount(); i++) hide(window.getChildAt(i), true);
            View page = page(activity);
            boolean already = (activity.getWindow().getAttributes().flags & SECURE) != 0;
            page.setTag(already);
            window.addView(page, new ViewGroup.LayoutParams(-1, -1));
            page.requestFocus();
            activity.getWindow().addFlags(SECURE);
        } else {
            window.removeView(cover);
            for (int i = 0; i < window.getChildCount(); i++) hide(window.getChildAt(i), false);
            if (Boolean.FALSE.equals(cover.getTag())) activity.getWindow().clearFlags(SECURE);
        }
    }

    private static void hide(View v, boolean hidden) {
        v.setImportantForAccessibility(hidden ? View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
                : View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
    }

    private static View page(Activity activity) {
        DaysideTheme t = DaysideTheme.of(activity);
        boolean phone = activity.getResources().getConfiguration().smallestScreenWidthDp < 600;
        TextView words = t.text(activity, "This " + (phone ? "phone" : "device") + " was signed out at home.",
                DaysideTheme.Type.TITLE, t.ink, false);
        int pad = Space.px(activity, Space.XL);
        words.setId(R.id.dayside_lost_cover);
        words.setGravity(Gravity.CENTER);
        words.setPadding(pad, pad, pad, pad);
        words.setBackgroundColor(t.background);
        words.setClickable(true);
        words.setFocusable(true);
        words.setFocusableInTouchMode(true);
        return words;
    }

    private static final Application.ActivityLifecycleCallbacks CALLBACKS = new Application.ActivityLifecycleCallbacks() {
        @Override public void onActivityResumed(Activity a) { apply(a); }
        @Override public void onActivityStarted(Activity a) { }
        @Override public void onActivityStopped(Activity a) { }
        @Override public void onActivityCreated(Activity a, Bundle b) { }
        @Override public void onActivityPaused(Activity a) { }
        @Override public void onActivitySaveInstanceState(Activity a, Bundle b) { }
        @Override public void onActivityDestroyed(Activity a) { }
    };
}
