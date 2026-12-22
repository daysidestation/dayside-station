package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import org.junit.Test;

/**
 * What an item is called is home's to say: it sends the words, and the shells read them through shell-kit's Lexicon
 * (owner, 2026-12-11: "for this course" on a poem collection). No string literal in the shells' main code says
 * "course" outside it, nothing works out a kind from an id or a title, and no label names a role.
 */
public class LexiconGuardTest {
    private static final Pattern LITERAL = Pattern.compile("\"(?:[^\"\\\\\\n]|\\\\.)*\"");
    private static final Pattern COURSE = Pattern.compile("(?i)\\bcourses?\\b");
    private static final String LEXICON = "../../../shell-kit/src/main/java/dev/daysidestation/dayside/shellkit/Lexicon.java";

    /** Role words that name no person: {file, literal, why}. */
    private static final String[][] ALLOWED = {
            { "SoundSheet.java", "\"Speaker\"", "the device's own speaker, beside its volume" },
            { "WidgetTarget.java", "\"Speaker\"", "a playback device with no name of its own" },
    };

    private interface Rule { boolean broken(String file, String line); }

    /** Every line of code in the shells' main trees that breaks {@code rule}, as "File:line text"; comments are not code. */
    private static List<String> lines(Rule rule) throws Exception {
        List<String> found = new ArrayList<>();
        // The test runs in the media-service shell's module directory.
        for (String root : new String[] { "src/main", "../../widgets/shell/src/main", "../../../shell-kit/src/main" }) {
            Path dir = Paths.get(root);
            assertTrue("no such tree: " + dir.toAbsolutePath(), Files.isDirectory(dir));
            try (Stream<Path> files = Files.walk(dir)) {
                for (Path p : (Iterable<Path>) files.filter(f -> f.toString().endsWith(".java"))::iterator) {
                    String file = p.getFileName().toString();
                    List<String> lines = Files.readAllLines(p, StandardCharsets.UTF_8);
                    for (int i = 0; i < lines.size(); i++) {
                        String code = lines.get(i).trim();
                        if (code.startsWith("//") || code.startsWith("*") || code.startsWith("/*")) continue;
                        if (rule.broken(file, code)) found.add(file + ":" + (i + 1) + " " + code);
                    }
                }
            }
        }
        return found;
    }

    private static List<String> lines(Pattern p) throws Exception { return lines((file, code) -> p.matcher(code).find()); }

    @Test public void noLiteralCourseOutsideTheLexicon() throws Exception {
        assertEquals("say it through the Lexicon", Collections.emptyList(), lines((file, code) -> {
            if (file.equals("Lexicon.java")) return false;
            Matcher m = LITERAL.matcher(code);
            while (m.find()) if (COURSE.matcher(m.group()).find()) return true;
            return false;
        }));
    }

    /** The phone does not work out what an item is: not from its id, its text kind, its library or its season's title. */
    @Test public void nothingClassifies() throws Exception {
        String lexicon = new String(Files.readAllBytes(Paths.get(LEXICON)), StandardCharsets.UTF_8);
        for (String gone : new String[] { "classify", "enum Kind", "\"text:", "\"readalong:", "\"fitness\"", "Specials", "matches(" })
            assertFalse("Lexicon still has " + gone, lexicon.contains(gone));
        assertEquals(Collections.emptyList(), lines(Pattern.compile("Lexicon\\.(classify|season|Kind)\\b|\\bisCourse\\(")));
    }

    /** A role's label is home's (a credit's own word), but for the {@link #ALLOWED} ones, which name no person. */
    @Test public void noRoleWordLiterals() throws Exception {
        Pattern role = Pattern.compile("\"(Artist|Album artist|Author|Narrator|Poet|Composer|Speaker|Presenter|Instructor)\"");
        List<String> used = new ArrayList<>();
        assertEquals(Collections.emptyList(), lines((file, code) -> {
            Matcher m = role.matcher(code);
            boolean broken = false;
            while (m.find()) {
                String literal = m.group();
                boolean allowed = Arrays.stream(ALLOWED).anyMatch(a -> a[0].equals(file) && a[1].equals(literal));
                if (allowed) used.add(file); else broken = true;
            }
            return broken;
        }));
        for (String[] a : ALLOWED) assertTrue(a[0] + " no longer says " + a[1] + ": drop it from the list", used.contains(a[0]));
    }
}
