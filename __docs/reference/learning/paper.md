# Paper cards and content references

Open [Lessons](lessons.md) in Admin, choose or create a draft, then expand
**Paper cards and narration**. Set the objective before leaving the editor.

A saved draft can print a QR cover with the objective, prompts and card count.
See [student handoff](student-lessons.md) for new batches, reprints and School access.

## Choose the paper

| Paper on the table | Print settings | How the scanner treats it |
| --- | --- | --- |
| Ordinary 3×5 or 4×6 index cards | Match the size and choose `placement` | The sheet supplies the geometry. Each use produces a new slide ID. |
| Cards you want to reorder or retake | Choose `3x5` or `4x6` and `blank`, `lined` or `template` | The printed batch and card number identify the card across photos. |
| More room for drawing or writing | Choose `two-up` | Two large marked slides fit on a Letter page. |

Print at **actual size** on US Letter. Turn off Fit to page. For a reusable placement
sheet, keep the four squares around each slot visible and lay the ordinary card inside
the frame. The optional margin strip can be cut out and attached to the card. Its Code,
Reference and KEY fields describe the content. A strip alone gives the card no permanent ID.

On marked stock, cut along the outside rule and keep the short coded rows and four black
squares with each card. Print a fresh batch when you need new IDs. Photocopying one
marked sheet repeats its IDs.

## Write the slide

A drawing can stand on its own. For a reference, put the short code in the left box and
the lookup value in the right box. A handwritten line at the bottom works too.

| Left | Right, for example | Check during review |
| --- | --- | --- |
| `SC` | `Mark 4:31` | The Readalong edition, chapter and verse |
| `PX` | `12345` | The title for that numeric Plex rating key. Use the key from your own library. |
| `WP` | `Germination` | The article title returned by the configured encyclopedia, which can suggest a close match |

For example, draw a seed and write `SC | Mark 4:31` on the first card. The presenter can
open the reading and return to the drawing. Put the question on a second card.

```text
POLL | Which part grows first?
A. Root
B. Flower
C. Fruit
KEY | A
```

Use at least two choices, lettered consecutively from A. Omit KEY for an opinion.
The first four written choices A, B, C, D map by position to controller buttons
**A, B, X, Y**. Editing choices in Admin clears the key. Select the correct answer again
before publishing.

## Capture and review

1. Select one or two cards per photo. Keep the phone parallel to the paper, use even
   light and include every corner. The scanner reads the printed layout, corrects
   perspective and crops the slot before transcription. If a mark is obscured, retake
   the missing card. Check that the neighboring card is absent from the crop.
2. Type the text or opt into AI transcription. That option sends the corrected card
   image to the configured provider. Correct the recognized lines before importing.
3. For a poll, inspect the reconstructed question and choices. For artwork, inspect the
   **actual crop and the audience image description**. Remove private notes and keys from
   both. A typed key stays private until reveal, but handwriting inside a displayed
   picture is visible from the start. Record narration only after checking what it says.
4. Confirm each slide and check the sequence. Choose **Move existing slide** to keep
   the earlier edits and recording. Choose **Replace slide** to use the retake with the
   same ID and narration. Ordinary cards have no match across scans. Remove or reorder
   those slides explicitly.
5. Clear pending scans, wait for **Saved**, then review the draft. Check any reference
   matches, save the approvals, review again and publish. Reopen the saved draft after
   an interruption.

## Why a reference can block publication

The [resolver](../../../__capabilities/learning/server/application/ResolveReference.mjs)
checks the reviewed match again at publication. A source can supply permitted stored
material, a fixed version or a live lookup. For a snapshot, either provider metadata or
the household Learning setting `snapshotPolicy` for that source code must allow storage.
An explicit denial from either wins. Plex keeps a media reference.

A live lookup requires both **optional** and explicit live approval. A beat with an
answer key, a graded beat, or a reference required for grading cannot depend on a live
lookup. Put the optional reading on a separate ungraded slide and include the facts
needed to answer in the question. If the source later disappears, the presenter can
return to the slide. The system does not silently substitute a different article or edition.

See [the card parser](../../../__capabilities/learning/portable/cards.mjs),
[print geometry](../../../__capabilities/printable-sheets/server/rendering/LessonSheet.mjs)
and [camera processing](../../../__capabilities/learning/server/adapters/CardCapture.mjs).
