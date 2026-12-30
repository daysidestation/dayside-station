# Document Processor

## Overview

A standalone Docker service, separate from the DaysideStation backend, that watches for scanned JPGs from a ScanSnap scanner, uses a vision LLM to intelligently group pages into documents, fix orientation, categorize, and name them — then feeds clean PDFs into Paperless-ngx for OCR and archival.

## Pipeline

```
ScanSnap → _Inbox/ (individual JPGs, one per page)
  → Filewatcher detects batch complete (15s debounce)
  → Move batch to _Processing/batch-{timestamp}/
  → Generate thumbnails, stitch into numbered contact sheet grid
  → Send grid to vision LLM (single API call)
  → LLM returns: document groupings, orientations, categories, dates, descriptions
  → Fix rotation, group pages into PDFs
  → Name: "YYYY-MM-DD - Category - Description.pdf"
  → Success → _Ready/  (Paperless auto-ingests)
  → Failure → _Pending/ (the batch's JPGs)
  → Paperless OCRs, archives
  → Post-consume script copies to Dropbox/Documents/YYYY/
```

## Folder Structure

```
Dropbox/Documents/
├── _Inbox/        ← raw JPGs from ScanSnap
├── _Processing/   ← a batch being worked on
├── _Ready/        ← clean PDFs → Paperless consumes here
├── _Pending/      ← failures (LLM down, a document that could not be built)
├── 2024/
├── 2025/
└── 2026/          ← final archive after Paperless OCR
```

## Vision LLM Strategy

- Generate small thumbnails (~300px wide) for all pages via `sharp`
- Overlay page number label on each thumbnail (SVG composite, southeast corner)
- Stitch into a single contact sheet grid (e.g. 5 columns)
- Send one image to vision LLM

Example response:

```json
{
  "documents": [
    {
      "pages": [1, 2, 3],
      "category": "Insurance",
      "description": "State Farm Auto Renewal",
      "date": "2026-03-15",
      "issues": { "2": "upside_down" }
    },
    {
      "pages": [4],
      "category": "Receipt",
      "description": "Home Depot Purchase",
      "date": "2026-03-28",
      "issues": {}
    }
  ]
}
```

There is one pass. `vision.mjs` also has `analyzeDetailPages`, which would send unclear pages again at higher resolution, but nothing calls it.

### Orientation Issues

LLM identifies per-page issues:
- `upside_down` → rotate 180
- `sideways_right` → rotate 90
- `sideways_left` → rotate 270

### Categories

Configurable via environment variable:

Tax, Medical, Insurance, Banking, Legal, Receipt, Correspondence, School, Church, Mortgage, Auto, Utility, Employment, Government

## Filewatcher & Batch Detection

- Watch `_Inbox/` with `chokidar` (Node.js)
- New JPG resets a 15-second debounce timer
- Timer expiry = batch complete → trigger processing
- Move the batch's files to `_Processing/batch-{timestamp}/` before starting
- A second timer (5 minutes from the first page) forces processing when pages keep arriving
- Manual override: `POST /process` on port 8190

## Image Processing & PDF Assembly

### Dependencies

- `sharp` — thumbnails, rotation, contact sheet grid, SVG label compositing. No native GUI deps (libvips comes prebuilt). Memory-efficient streaming for large batches.
- `pdf-lib` — assemble JPGs into PDFs. Pure JS, no native deps.

### Contact Sheet Construction

```
┌─────┬─────┬─────┬─────┬─────┐
│  1  │  2  │  3  │  4  │  5  │
├─────┼─────┼─────┼─────┼─────┤
│  6  │  7  │  8  │  9  │ 10  │
├─────┼─────┼─────┼─────┼─────┤
│ ... │     │     │     │     │
└─────┴─────┴─────┴─────┴─────┘
```

Each thumbnail carries its page number in the bottom-right corner (`addPageLabel` in `images.mjs`).

### Per-Batch Pipeline

1. Generate thumbnails (300px wide) with page number overlays
2. Stitch into contact sheet grid
3. Send to vision LLM → get document groupings
4. Fix orientation on source JPGs (full resolution)
5. For each document group: create PDF, embed pages, save with LLM-chosen filename
6. Each PDF is written to `_Ready/` as it is built. A name already there gets ` (2)`
7. A page is deleted once its document is in `_Ready/`. Pages of a document that failed, or that the model put in no document, move to `_Pending/`. Put them back in `_Inbox/` to try only those again
8. One batch runs at a time. Pages that arrive meanwhile are the next batch

## Date Resolution

Priority:
1. Document-level date identified by vision LLM (from page content)
2. The day the batch is processed (UTC)

Paperless also extracts dates during OCR (`DOCUMENT_CREATED` vs `DOCUMENT_ADDED`), but the vision LLM's date is used for the initial filename since it runs first.

## Paperless Post-Consume Script

After Paperless ingests from `_Ready/`, `src/post-consume.sh` copies the processed PDF to `/data/Documents/<year>/`. The year comes from `DOCUMENT_CREATED`, or today when Paperless has no date. Paperless runs it through its `PAPERLESS_POST_CONSUME_SCRIPT` setting.

## Docker Deployment

Lives in `__app_modules/household/documents/services/document-processor/`.

The folder's `Dockerfile` and `docker-compose.yml` are the source of truth. The four Dropbox folders are mounted under `/data`, from the path in `DROPBOX_DOCUMENTS`. Settings come from an `.env` file beside the compose file:

| Variable | Default | Meaning |
|---|---|---|
| `OPENAI_API_KEY` | none | The vision model is called through the OpenAI client. No key is baked into the image |
| `VISION_MODEL` | `gpt-4o` | Model name |
| `CATEGORIES` | empty | Comma-separated categories the model may use |
| `DEBOUNCE_MS` | `15000` | Wait after the last new page |
| `STALE_BATCH_MS` | `300000` | Longest wait after the first page |
| `PORT` | `8190` | The manual trigger's port |
| `DROPBOX_DOCUMENTS` | none | Host folder that holds `_Inbox` and the others |
| `DOCKER_NETWORK` | none, required | The existing Docker network to join |

### Manual trigger

Port 8190 exposes:
- `POST /process` — force-process whatever is in `_Inbox/`
- `GET /status` — current state (idle, processing, last batch result)

## Files

```
__app_modules/household/documents/services/document-processor/
├── Dockerfile
├── docker-compose.yml
├── .env.example
├── package.json
└── src/
    ├── watcher.mjs       ← chokidar on _Inbox/, both timers
    ├── processor.mjs     ← orchestrates the pipeline
    ├── vision.mjs        ← vision model call, prompt, response parsing
    ├── images.mjs        ← thumbnails, rotation, contact sheet (sharp)
    ├── pdf.mjs           ← page grouping → PDF assembly, file names (pdf-lib)
    ├── post-consume.sh   ← Paperless script that fills the year folders
    └── server.mjs        ← Express for manual trigger + status
```
