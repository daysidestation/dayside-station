# Select a balanced Starter Library

Use this plan when preparing the public catalog. All titles below are candidates. The [publication review](starter-library-publication.md) determines which editions can ship worldwide. The household chooses what to install during onboarding or later in Admin. Keep demo identities, activity generators and operator-only footage out of both selections.

## Budgets

Use decimal MB (1,000,000 bytes). The first selection is part of the full catalog. A household can skip any category. Offer a complete usable example in each category, including at least one workout people can follow in real time.

| Category | First MB | Total MB | First selection | Further choices |
|---|---:|---:|---|---|
| Movies | 110 | 1,500 | [The Great Train Robbery](https://www.loc.gov/item/00694220/) (1903), silent print | Big Buck Bunny and a short silent comedy |
| TV | 100 | 1,500 | Two episodes of Air Force Report, [Painting Planes](https://www.dvidshub.net/video/420350/air-force-report-painting-planes) and [Washing an Aircraft](https://www.dvidshub.net/video/322278/air-force-report-washing-aircraft) | Caminandes and a season of aviation or space stories |
| Fitness | 255 | 2,400 | Easy bike ride plus [Fit for Duty — Aerobics](https://www.dvidshub.net/video/154330/fit-duty-aerobics), 26 minutes, no equipment | [Cardio and strength](https://www.dvidshub.net/video/154455/fit-duty-cardio-and-strength), [Pilates](https://www.dvidshub.net/video/154448/fit-duty-yoga-pilates-legs), [indoor cycling](https://www.youtube.com/watch?v=2hcFJWgoDBI) and separate NASA and Army demonstrations |
| Audiobooks | 100 | 800 | [Alice’s Adventures in Wonderland](https://librivox.org/200), LibriVox edition 200, 2 h 59 min, 86 MB ZIP | A second complete book and short stories |
| Music | 80 | 600 | An aria and selected variations from [Open Goldberg Variations](https://opengoldbergvariations.org/), performed by Kimiko Ishizaka | Complete recording with ordered track titles |
| Magazines | 55 | 400 | One complete issue of [The Brownies’ Book](https://www.loc.gov/item/22001351/) | A second issue and [Malaeska](https://tile.loc.gov/storage-services/public/gdcmassbookdig/malaeskaindianwi00step/malaeskaindianwi00step.pdf), a Beadle dime novel |
| Books | 35 | 300 | [The Story of the Three Little Pigs](https://www.loc.gov/item/84181093/), illustrated by L. Leslie Brooke | A second illustrated book for independent readers |
| Personal photos | 10 | 100 | Birthday and Fitness sample albums | Additional opt-in albums |
| Artwork | 20 | 200 | [Wheat Field with Cypresses](https://www.metmuseum.org/art/collection/search/436535) and a still life | A small rotating gallery from museum open-access collections |
| Piano | 25 | 250 | Introduction to Piano, adapted from Evan Roth under CC BY 4.0 | A graded sequence based on the original 1850 [Beyer Op. 101](https://imslp.org/wiki/Vorschule_im_Klavierspiel,_Op.101_(Beyer,_Ferdinand)) |
| Sheet music | 10 | 100 | Minuet in A minor, BWV Anh. 120 | Scores paired with the piano exercises |
| School | 50 | 350 | Count to five with its checkpoint | Short reading and arithmetic lessons |
| **Total** | **850** | **8,500** | | |

Reserve 500 MB inside the 9 GB target for metadata, retained versions, staged updates and other objects. Include posters, captions and credits in pack sizes. If an update needs more room, reduce the selection before staging. Maintain another 1 GB outside the target against the [R2 Standard allowance](https://developers.cloudflare.com/r2/pricing/#free-tier). Check account-wide usage, storage class and request counts separately. The budget cannot guarantee a zero bill.

## Check coverage and capacity

From the repository root, run `node tools/scripts/starter-library/plan-storage.mjs` for a read-only estimate from draft manifests. It excludes the large exercise demonstrations and the supplementary piano course from the first selection. It reports missing categories and pending reviews. Empty categories are open acquisition work. Draft bytes are declarations, not measured bucket usage.

For the balanced release, run the following after verifying the signed catalog. Pass all recommended pack IDs with versions as separate arguments. OTHER_BYTES is the measured peak of all storage outside this catalog, including existing and staged objects that will coexist. Count each retained object once. The tool conservatively sums catalog pack bytes without deducting shared blobs.

```sh
node tools/scripts/starter-library/plan-storage.mjs "$RELEASE_DIR/catalog.json" "$OTHER_BYTES" "${RECOMMENDED_PACKS[@]}"
```

The release check fails if any category is absent from the first selection, exceeds either allocation, or would push storage over 9 GB. It resolves dependencies using the installer’s rules. A pass establishes size and coverage only. Review titles manually and run the signed release checks separately. Smaller specialist releases can still use the ordinary publication workflow.

## Edition and playback checks

- **Film and TV.** Check the actual print, restoration, title cards, score and sound effects. Prefer original silent footage. Keep the episode order, credits and individual rights evidence. Check opening, seeking and completion offline.
- **Fitness.** Verify that a participant can follow the entire workout. Keep drills and exercise explanations separately labeled. Check the soundtrack and marks under [DVIDS policy](https://www.dvidshub.net/about/copyright). Do not count cockpit footage as a coached ride.
- **Audio.** Verify the underlying work and recording independently. LibriVox states US public-domain status. Hold Alice until worldwide distribution for the text and each performance is documented. Measure extracted chapter files. Check ordered playback, chapter boundaries and resume after a restart in the normal media library.
- **Periodicals.** Check every contributor, illustration and cover. Review historical content for audience suitability. Preserve issue date, cover, page order and spread orientation. Use the existing books page manifest for offline reading. Keep source PDFs as preparation inputs. Verify page turning and resume without Komga.
- **Piano.** Distinguish the CC BY introduction from public-domain historical exercises. Verify the original edition, avoid later editorial additions, and document any new instructions. Test lesson progression, keyboard input and score display. A method-book PDF alone does not supply an interactive course.
- **All categories.** Install from the simulated origin on a fresh station with no household media servers. Confirm credits offline, install again without duplicate downloads, then disable and check that household content and history survive.

## Photo albums

The [photo album proposal](../../__capabilities/starter-library/packs/photo-albums/pack.json) belongs to personal photos. Keep these sample albums separate from featured artwork and paged reading. It groups five birthday photographs and four gym photographs by album and index. The public release still requires a signed rights review for each image.

For a local preview, download each original from its `reviewCandidate.source`, verify its byte count and SHA-256 against the asset, and place it under `media/img/albums/` using the asset's relative path. Keep the manifest outside the media folder. Skip identical files and stop on a conflicting path. Use a fresh destination for testing.

| Album | Local slideshow | Expected photos |
| --- | --- | ---: |
| Birthday | `files:img/albums/birthday` | 5 |
| Fitness | `files:img/albums/fitness` | 4 |

Check the order and playback of both folders through the files provider. After a signed installation, the equivalent album references are `starter:album-birthday` and `starter:album-fitness`. If the household uses Immich, import the same originals, create the two albums, then change the slideshow references to `immich:album:<id>` after checking the order. The Immich proxy only forwards requests to a configured server. Local previews require no server credentials. Remove only files that still match the inventory and keep any household edits.

For additions, record the exact source page, photographer, license, original link and checksum. Inspect the image and embedded metadata for faces, names, private locations and other rights concerns. A search filter alone cannot establish permission. Keep original photographs out of Git.

### Browse an installed album

The Library discovers **Photos** under **Other** when the installed catalog contains available photos. To put it in a named group, add this shelf under that group's `shelves` in the household media library configuration.

```yaml
- key: photos
  title: Photo Albums
  word: Memories
  from: ["starter:photos"]
  levels: [album, photo]
```

Use `starter:photos` as the list query to return albums. Use an album ID as the next query to list its photos or to start its slideshow. The content source reads only the installed edition and its current review state. To use the household's Immich albums instead, change `from` to `["immich:"]`. Both sources use `IContentSource`. The Immich HTTP proxy handles credentials only for an actual Immich server.
