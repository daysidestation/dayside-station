# SchoolCalc TI-86 emulator gate

SchoolCalc uses MAME's maintained TI-86 driver as a release gate. Emulator
testing does not replace the physical test ladder, but no new Z80 binary may
reach a calculator before its exact packaged bytes pass here.

## ROM provenance

MAME does not include the copyrighted TI-86 ROM. Dump a ROM from a calculator
in the SchoolCalc fleet only after the battery and backup gates in
[`hardware-test-gates.md`](./hardware-test-gates.md) pass:

```sh
/path/to/ti86-graph-link romdump /secure/path/calculator-a.rom
```

Keep ROM dumps outside the repository. The gate accepts only a 262,144-byte
image whose SHA-1 matches a TI-86 revision declared by MAME. It stages the ROM
under MAME's required filename in a private temporary directory and removes
that directory after each run.

## Exact-release scenario harness

The scenario harness boots the calculator's owned ROM, provisions every file
from one `complete-install.json` through MAME's emulated Grey Graph Link, then
launches the transferred `ASCHL` BASIC entry point through TI-OS's Program
menu. It drives F1-F5, arrows, ENTER, EXIT, CLEAR, and ON through MAME's
actual TI-86 key matrix and captures the complete 128x64 framebuffer after
each step. A missing frame, timeout, unchanged required transition, or a
route that never reaches the SchoolCalc inverse header fails the run. This is
the release gate: it proves the container bytes, Graph Link transfer, TI-OS
Program menu, TI-BASIC `Asm(` launcher, and calculator key matrix together.
The release timeout allows a complete 9600-baud install rather than assuming
memory writes are instantaneous.

```sh
node __app_modules/learning/school/services/ti86-app/tools/ti86-mame-scenario-harness.mjs \
  --rom /secure/path/calculator-a.rom \
  --bundle __app_modules/learning/school/services/ti86-app/dist/install-ti86a-RELEASE \
  --graph-link /path/to/ti86-graph-link
```

Editable flows live in `testing/mame-scenarios.yml`. PNGs and a digest-bearing
JSON report are written below `dist/mame-scenarios/`. A complete scenario run
is now required before transferring a new SchoolCalc release to hardware.
The test matrix is in [`cli-test-plan.md`](./cli-test-plan.md).

`testing/mame-scenarios.yml` covers the default v1 route: cold launch into
Enter Code, an unknown code's relay request, a resolved code's prescription, the
AGAIN and HARD card spacing, the blank F2, pause and resume, study → quiz →
queued result → QR, a completed code reopening its result, and proof that the
inactive routes cannot be reached. Every scenario after the first needs the
matching `SCSP`/`SCP1`/`SCL1` fixture provisioned first.

The retained cases in
[`testing/cli-cases`](../../../../__app_modules/learning/school/services/ti86-app/testing/cli-cases/)
exercise the v0 profile, Subject and Catalog routes, which the default v1
installation leaves out. They are not acceptance evidence for v1.

### Timing is part of the protocol

A full starter release takes about 85 seconds to traverse the emulated Graph
Link. After `ASCHL` starts, SCHLCALC checks the installed SCX1 runtime
envelopes before it draws its first screen; allow 1,200 emulated frames (about
20 seconds) before treating the retained LCD as a failure. Entering a child
runtime performs a durable state handoff, so give that transition 300 frames.
The harness emits a five-second transfer-progress line and a 300-frame
heartbeat, making expected validation work distinguishable from a stalled
transport or a failed runtime.

Named scenarios can additionally require decoded authored text or a semantic
control on a captured LCD frame. This keeps a wrong-but-different page from
passing a route solely because its pixels changed.

Every runtime shares one keypad boundary for contrast: `2nd` then a held UP or
DOWN writes the TI-86 contrast port and must leave the framebuffer unchanged.
The owned v1.4 MAME run does not deliver scripted key fields to a child
runtime's direct matrix loop, so emulation is not evidence for this path. Prove
it on a physical calculator.

## Interactive exact-release CLI

`ti86.cli.mjs` is the fast, exploratory companion to the named scenario
harness. It does **not** simulate SchoolCalc in JavaScript: each invocation
starts MAME's TI-86 driver with an owned ROM, sends the exact digest-pinned
release through the emulated Graph Link PTY, launches the transferred
TI-BASIC `ASCHL` program through TI-OS, presses MAME's actual calculator key
matrix, and reads the emulated LCD's 128×64 bitmap at `$FC00`.

Use it to reproduce a report, explore a new path, or turn a confirmed path
into a named regression scenario. `--keys`, `--text`, and `--wait` are kept
in the order supplied, so a runtime handoff can settle before its next key:

```sh
node tools/cli/ti86.cli.mjs \
  --bundle __app_modules/learning/school/services/ti86-app/dist/install-ti86a-RELEASE \
  --rom /secure/path/calculator-a.rom \
  --load ASCHL --wait 1200 \
  --keys 0,0,1,2,3,4 --wait 120 \
  --key F1 --wait 600 \
  --screens each --screen hybrid \
  --output /private/tmp/schoolcalc-transcript.txt
```

`--load ASCHL` always uses the real TI-OS Program menu. The first post-load
wait is intentional: the shell checks all installed runtime envelopes and
checksums before presenting Enter Code. The tool can transfer a
diagnostic subset with `--transfer NAME,NAME`; ordinary release proof must
omit that flag and transfer the complete manifest.

For a bounded state/renderer investigation, `--debug-memory CAFA:32` appends
only that final 32-byte TI-86 RAM window as `SCHOOLCALC_MEMORY` to the
transcript. It is a diagnostic aid, not an alternative to screen-based UX
evidence.

For an exact QR-output receipt check, follow `MARK` with `SECOND,EXIT` to
leave SchoolCalc, then append `--debug-receipt`. The CLI requests `DSQOUT`
over the same virtual Graph Link, verifies the received TI String and `SCO1`
CRC, and appends its base sequence and marked result indexes. This validates a
private self-report only; it never treats an optical scan as server upload.

The virtual Graph Link is intentionally paced. If the calling terminal has a
short command window, add `--detach --output /private/tmp/run.txt`; the CLI
starts an identical worker in its own process session and writes its stderr
to `/private/tmp/run.txt.log`. Inspect the transcript only after the worker
finishes—detachment does not skip, inject, or accelerate any release step.

Screen modes are:

- `hybrid` (default): recognized authored text plus semantic controls, then
  compact Braille only for residual graphics;
- `text`: recognized glyphs and semantic controls only;
- `braille`: direct 2×8-pixel LCD approximation;
- `pixels`: exact 128×64 `.`/`█` rows.

The semantic transcript sweeps every supported authored font at all legal
horizontal/vertical offsets and both LCD polarities. It reserves either fixed
full-frame QR profile first, then recognises authored text, then admits known
design-system primitives such as `❯`, `●`, and `○` only in the remaining
pixels before applying Braille fallback. That order prevents a decorative
shape that happens to match inside a letter from fragmenting an authored word.
It reports QR placement/profile rather than inventing text out of QR modules.
Ambiguous compact glyphs are emitted explicitly (for example `{0/O}`) rather
than guessed. This keeps one screen to about ten readable terminal rows while
retaining a deterministic exact-pixel mode for assertions.

The required testing ladder is:

1. Reproduce and inspect behavior with this exact-release CLI.
2. Promote the stable key path and semantic screen assertions into
   `testing/mame-scenarios.yml` / automated tests.
3. Run the complete release scenario against the owned ROM.
4. Only then perform the focused physical TI-86 smoke test for transfer,
   calculator LCD/keys, and real-cable behavior.

The emulator gate is therefore the inner development loop; it does not claim
to prove USB hardware, physical link timing, battery-backed RAM, or the ESP
relay.

## Scope still required

Further emulator fixtures must add:

- UP, DOWN, LEFT, RIGHT and F1–F5 navigation paths;
- framebuffer snapshots and pixel comparisons for every runtime component;
- exact SCQR framebuffer comparison against the fixed Version-5/M host oracle
  for minimum, progress, and maximum assessment records, including the sparse
  MARK/LATER rail; DSQ must remain unchanged while F1 creates or updates only
  DSQOUT;
- exact SCNATIVE valid/rejected screens for all six implemented operations,
  with the complete TI variable/settings set unchanged before and after;
- TI-OS String creation, replacement, parser rejection, and durable-state
  transaction inspection;
- APD, wake, `2nd` + `OFF`, native-function handoff, and return-to-shell state;
- induced interruption around every persistent-state commit phase.

These remain prerequisites for moving the corresponding feature to the next
physical-test rung.
