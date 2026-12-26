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
 * "course" outside it, no label names a role, and no new test of an id's prefix or a season's title comes in.
 */
public class LexiconGuardTest {
    private static final Pattern LITERAL = Pattern.compile("\"(?:[^\"\\\\\\n]|\\\\.)*\"");
    private static final Pattern COURSE = Pattern.compile("(?i)\\bcourses?\\b");
    private static final String LEXICON = "../../../../../__platforms/android/shell-kit/src/main/java/dev/daysidestation/dayside/shellkit/Lexicon.java";

    /** Role words that name no person: {file, literal, why}. */
    private static final String[][] ALLOWED = {
            { "SoundSheet.java", "\"Speaker\"", "the device's own speaker, beside its volume" },
            { "WidgetTarget.java", "\"Speaker\"", "a playback device with no name of its own" },
    };

    /**
     * Tests of an id's prefix for a text or song source, as "file literal": what each decides is where a thing opens or
     * plays, or what its id is, and not its words, but for the two said below.
     */
    private static final String[] ID_TESTS = {
            // The id's own grammar: its canonical form, its edition, and the text kind the reader opens.
            "TextIds.java talks/", "TextIds.java hymn/", "TextIds.java talk:", "TextIds.java readalong:poetry/",
            "TextIds.java ^readalong:scripture/", "TextIds.java ^singalong:", "TextEdition.java c:text:", "TextEdition.java text:",
            // The page's layout: the text library's routes, a book's chapter grid.
            "BrowseActivity.java c:text:", "ChapterGrid.java c:text:", "ContinueRow.java text:scripture/",
            // An item's book, conference or collection, read out of its id.
            "TextRows.java ^talk:", "TextRows.java ^readalong:poetry/", "TextRows.java ^readalong:scripture/", "KeepChoices.java ^text:scripture/",
            // The list a text item plays from, and that home's hymnal is not a playlist to keep.
            "KeepChoices.java text:", "TextRows.java text:", "Lookup.java text:",
            "Lookup.java ^singalong:hymn/", "BrowseTree.java ^singalong:",
            // A shelf can open a playable poem series, whose queue belongs to the text library.
            "LibraryShelves.java text:poem/",
            // Songbooks: which songs the phone lists, a song's number from its id, the page a shelf opens.
            "Lookup.java singalong:", "Lookup.java singalong:hymn/", "BrowseTree.java singalong:", "LibraryShelves.java singalong:",
            // A search match that is a speaker's list of talks.
            "BrowseTree.java text:talk/speaker/",
            // Words, but of the text library's roots, which home sends no units for: "5 volumes", "12 conferences".
            "Lookup.java text:scripture", "Lookup.java text:talk", "Lookup.java text:hymn", "Lookup.java text:poem",
    };

    /** Tests of a season's title, as "file literal": each only asks whether the title is more than its number. */
    private static final String[] SEASON_TESTS = {
            "SeriesLine.java (?i)season\\\\s*\\\\d+",     // a title that is only the number is said by the number rule
            "ContextBlock.java Season ",              // a season with a name of its own has no short form
            "VideoRows.java (?i)season\\\\s+(\\\\d+)",   // the number itself, when home gave no index
    };

    private interface Rule { boolean broken(String file, String line); }

    /** Every line of code in the shells' main trees that breaks {@code rule}, as "File:line text"; comments are not code. */
    private static List<String> lines(Rule rule) throws Exception { return lines(rule, SHELLS); }

    /** The test runs in the media-service shell's module directory. */
    private static final String[] SHELLS = { "src/main", "../../../../widgets/android/widgets/shell/src/main", "../../../../../__platforms/android/shell-kit/src/main" };
    private static final String[] WITH_PAYLOAD = { SHELLS[0], SHELLS[1], SHELLS[2], "../payload/src/main" };

    private static List<String> lines(Rule rule, String[] roots) throws Exception {
        List<String> found = new ArrayList<>();
        for (String root : roots) {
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

    private static final String TEST = "(?:startsWith|contains|equals|equalsIgnoreCase|matches|compile)\\(";
    /** startsWith("text:poem/"), contains("c:" + "text:"), Pattern.compile("^singalong:..."): group 1 and 2 the prefix. */
    private static final Pattern ID_TEST = Pattern.compile(TEST + "(?:\"([cp]:)\" \\+ )?\"(\\^?(?:[cp]:)?"
            + "(?:text:(?:[a-z]+/?)*|(?:singalong|readalong):(?:[a-z]+/)?|(?:talks?|hymn|poem|poetry|scripture)[:/]))");
    /** A pattern over "season", or a title compared with "Season 2" or "Specials", either way round. */
    private static final Pattern SEASON_TEST = Pattern.compile("\"([^\"]*[Ss]eason[^\"]*\\\\\\\\[sd][^\"]*)\"|" + TEST
            + "\"((?:[Ss]eason |[Ss]pecials)[^\"]*)\"|\"((?:[Ss]eason |[Ss]pecials)[^\"]*)\"\\.equals");

    /** The tests {@code p} finds, as "file literal", that {@code allowed} does not list; an entry nothing uses is reported too. */
    private static List<String> unlisted(Pattern p, String[] allowed) throws Exception {
        List<String> left = new ArrayList<>(Arrays.asList(allowed));
        List<String> found = lines((file, code) -> {
            Matcher m = p.matcher(code);
            boolean broken = false;
            while (m.find()) {
                StringBuilder literal = new StringBuilder(file).append(' ');
                for (int g = 1; g <= m.groupCount(); g++) if (m.group(g) != null) literal.append(m.group(g));
                left.remove(literal.toString());
                if (!Arrays.asList(allowed).contains(literal.toString())) broken = true;
            }
            return broken;
        }, WITH_PAYLOAD);
        for (String unused : left) found.add("listed, but no longer there: " + unused);
        return found;
    }

    /** An id says where a thing is, not what it is called: a new test of one is listed here with its reason, or is home's to answer. */
    @Test public void noNewTestOfAnIdsPrefix() throws Exception { assertEquals(Collections.emptyList(), unlisted(ID_TEST, ID_TESTS)); }

    /** A season's title does not say whether it is a course, nor whether it may be shuffled. */
    @Test public void noNewTestOfASeasonsTitle() throws Exception { assertEquals(Collections.emptyList(), unlisted(SEASON_TEST, SEASON_TESTS)); }

    /** What the two patterns catch. */
    @Test public void thePatternsCatchTheTestsTheyAreFor() {
        for (String code : new String[] { "if (id.startsWith(\"text:poem/\"))", "id.startsWith(\"c:\" + \"text:\")", "Pattern.compile(\"^singalong:[^/]+\")",
                "id.contains(\"readalong:poetry/\")", "local.startsWith(\"hymn/\")" }) assertTrue(code, ID_TEST.matcher(code).find());
        for (String code : new String[] { "title.matches(\"(?i)season\\\\s*\\\\d+\")", "title.startsWith(\"Season \")", "\"Specials\".equalsIgnoreCase(title)",
                "title.equals(\"Specials\")" }) assertTrue(code, SEASON_TEST.matcher(code).find());
        for (String code : new String[] { "\"season\".equals(kind)", "return \"Season \" + n;", "row.contains(\"text\")", "b.append(\"season:\")" })
            assertFalse(code, SEASON_TEST.matcher(code).find() || ID_TEST.matcher(code).find());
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
