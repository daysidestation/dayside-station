package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import org.junit.Test;

/**
 * The lexicon is the only source of the collection nouns (owner, 2026-12-11: "for this course" on a poem
 * collection). No string literal in the shells' main code says "course" outside shell-kit's Lexicon: a sentence
 * that names a collection asks the lexicon with the item's kind.
 */
public class LexiconGuardTest {
    private static final Pattern LITERAL = Pattern.compile("\"(?:[^\"\\\\\\n]|\\\\.)*\"");
    private static final Pattern COURSE = Pattern.compile("(?i)\\bcourses?\\b");

    @Test public void noLiteralCourseOutsideTheLexicon() throws Exception {
        List<String> found = new ArrayList<>();
        // The test runs in the media-service shell's module directory.
        for (String root : new String[] { "src/main", "../../widgets/shell/src/main", "../../../shell-kit/src/main" }) {
            Path dir = Paths.get(root);
            assertTrue("no such tree: " + dir.toAbsolutePath(), Files.isDirectory(dir));
            try (Stream<Path> files = Files.walk(dir)) {
                for (Path p : (Iterable<Path>) files.filter(f -> f.toString().endsWith(".java"))::iterator) {
                    if (p.getFileName().toString().equals("Lexicon.java")) continue;
                    List<String> lines = Files.readAllLines(p, StandardCharsets.UTF_8);
                    for (int i = 0; i < lines.size(); i++) {
                        String line = lines.get(i);
                        String code = line.trim();
                        if (code.startsWith("//") || code.startsWith("*") || code.startsWith("/*")) continue;
                        Matcher m = LITERAL.matcher(line);
                        while (m.find()) if (COURSE.matcher(m.group()).find()) found.add(p.getFileName() + ":" + (i + 1) + " " + m.group());
                    }
                }
            }
        }
        assertTrue("say it through the Lexicon: " + found, found.isEmpty());
    }
}
