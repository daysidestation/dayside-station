package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * The quality words: a rung's label ("720p", "Audio only", "Auto") and why the item plays at its quality (the
 * answer's source; the Quality sheet's line and the More sheet's detail). The control is QualityControl. Pure.
 */
final class QualityRows {
    private QualityRows() { }

    /** The Keep row's id: auto-adjust off for this play, back at the item's own quality (ContextQuality.keep). */
    static final String KEEP = "keep";
    /** Why the quality is lower after an automatic step down. */
    static final String STEPPED = "stepped down: slow connection";

    /** "720p", "Audio only", "Auto". */
    static String label(String id) {
        if (ContextQuality.AUDIO.equals(id)) return "Audio only";
        if (ContextQuality.AUTO.equals(id) || id == null || id.isEmpty()) return "Auto";
        return id + "p";
    }

    /** Why the item plays at its quality: from the answer's source, a ceiling first. "" when it is the default. */
    static String reason(ContextQuality.Answer a, dev.daysidestation.dayside.shellkit.Lexicon.Words words) {
        dev.daysidestation.dayside.shellkit.Lexicon.Words w = words == null ? dev.daysidestation.dayside.shellkit.Lexicon.of(dev.daysidestation.dayside.shellkit.Lexicon.Kind.UNKNOWN) : words;
        if (a == null) return "";
        if (a.capped) return "cellular limit";
        switch (a.source) {
            case "explicit": return "set for this play";
            case "remembered":
            case "rememberedDefault": return "set for " + w.thisCollection();
            case "intent": return "set for what you are doing";
            case "collection": return "household setting for " + w.thisCollection();
            case "library": return "household setting for this library";
            case "personClass": return "your default";
            default: return "";
        }
    }

    /** The More sheet's Quality row detail: "720p · cellular limit", "Auto". */
    static String summary(ContextQuality.Answer a, String decided, dev.daysidestation.dayside.shellkit.Lexicon.Words words) {
        String why = reason(a, words);
        String what = label(ContextQuality.qualityId(decided));
        return why.isEmpty() ? what : what + " · " + why;
    }
}
