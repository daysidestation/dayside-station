package dev.daysidestation.dayside.shellkit;

import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/** Every touch ripple is bounded (owner, phone 392: a long press drew a circle far past its row). */
public class RipplesTest {
    @Test public void pressableOfNullOrTransparentGetsAMask() {
        // pressable(null): no fill, the mask is the view's rectangle.
        assertEquals(Ripples.RECT, Ripples.maskFor(false, false));
        // pressable(round(transparent, r)): the mask is the shape's own corners in white (a transparent fill
        // as its own mask would hide the ripple; no mask at all would make it unbounded).
        assertEquals(Ripples.SHAPE, Ripples.maskFor(true, true));
        // A plain ColorDrawable (the mini bar's): the rectangle.
        assertEquals(Ripples.RECT, Ripples.maskFor(false, true));
    }

    @Test public void thePressedTintIsCalm() {
        assertEquals(0x1F, Ripples.PRESSED_ALPHA);
        assertEquals(0x1F, new ThemeColors(true, 0xFF101814, 0xFF18201C, 0xFFFFFFFF, 0xFF4CAF50, 0xFF2196F3, 0xFFE53935, 0xFFFFB300).ripple >>> 24);
    }

    @Test public void pressablePassesAMaskAndNoRippleIsBuiltWithout() throws IOException {
        String theme = new String(Files.readAllBytes(Paths.get("src/main/java/dev/daysidestation/dayside/shellkit/DaysideTheme.java")), StandardCharsets.UTF_8);
        assertTrue(theme.contains("new RippleDrawable(ColorStateList.valueOf(ripple), fill, mask(fill))"));
        // The repository: the platform's own modules and every owner's android/ folder.
        Path root = Paths.get("../../..").toAbsolutePath().normalize();
        int[] features = { 0 };
        Pattern unmasked = Pattern.compile("new\\s+(?:android\\.graphics\\.drawable\\.)?RippleDrawable\\([^;]*,\\s*null\\s*\\)");
        Pattern borderless = Pattern.compile("selectableItemBackgroundBorderless");
        List<String> bad = new ArrayList<>();
        for (String tree : new String[] { "__platforms/android", "__capabilities", "__app_modules" })
        try (Stream<Path> files = Files.walk(root.resolve(tree))) {
            files.filter(p -> p.toString().contains("/android/") && (p.toString().endsWith(".java") || p.toString().endsWith(".xml"))
                            && p.toString().contains("/src/main/") && !p.toString().contains("/build/"))
                    .forEach(p -> {
                        if (p.toString().contains("/cap/")) features[0]++;
                        try {
                            String s = new String(Files.readAllBytes(p), StandardCharsets.UTF_8);
                            Matcher m = unmasked.matcher(s);
                            if (m.find() || borderless.matcher(s).find()) bad.add(root.relativize(p).toString());
                        } catch (IOException unreadable) { /* skip */ }
                    });
        }
        assertTrue("the features' sources were read", features[0] > 100);
        assertTrue("unbounded ripples in " + bad, bad.isEmpty());
    }
}
