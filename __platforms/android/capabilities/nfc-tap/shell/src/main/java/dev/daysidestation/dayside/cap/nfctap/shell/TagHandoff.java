package dev.daysidestation.dayside.cap.nfctap.shell;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;

import java.util.List;

/** Hands the system's original tag intent to somebody else, never back to Dayside. */
final class TagHandoff {
    private TagHandoff() { }

    static boolean open(Activity activity, Intent original) {
        if (original == null) return false;
        Intent target = new Intent(original);
        target.setComponent(null);
        target.setPackage(null);
        target.setSelector(null);
        try {
            List<ResolveInfo> matches = activity.getPackageManager().queryIntentActivities(target, PackageManager.MATCH_DEFAULT_ONLY);
            boolean external = false;
            for (ResolveInfo match : matches) {
                if (match.activityInfo != null && !activity.getPackageName().equals(match.activityInfo.packageName)) {
                    external = true;
                    break;
                }
            }
            if (!external) return false;
            Intent chooser = Intent.createChooser(target, "Open with another app");
            chooser.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, new ComponentName[] {
                    new ComponentName(activity, TapActivity.class),
                    new ComponentName(activity, AdminActivity.class),
            });
            activity.startActivity(chooser);
            return true;
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            return false;
        }
    }
}
