# Gaming Architecture

Gaming is a thin deterministic protocol shared by contexts that define games. The kernel owns session identity, ruleset version, revision, seed, participants, seats, command/event envelopes, and coordinator contracts. It does not own phases, rounds, scoring policy, devices, rendering, AI, or printing.

Canonical packages:

- `__capabilities/gaming/portable/kernel`: protocol, runtime, authority strategies, and coordinator.
- `__capabilities/gaming/portable/experience`: portable result contracts.
- `__capabilities/gaming/portable/mechanics`: deterministic dice, selection, scoring, deadlines, turn order, and random streams.
- `__capabilities/gaming/portable/rulesets`: context-owned game behavior.
- `shared/interaction`: semantic input and experience manifests.
- `shared/presentation/scenes`: optional sprite/tile scene compilation and semantic actions.
- `__capabilities/gaming/browser/platform`: environment-neutral session client, UI primitives, input normalization, authority, projections, and runtime.
- `__app_modules/games/party-games/browser`: co-located surface policy, setup, hardware bridges, companions, and effects.
- `__app_modules/games/party-games/browser/experiences`: portable production presenters and their experience-specific UI.
- `frontend/src/lib/presentation`: reusable presentation runtime; it has no game authority.
- `frontend/src/dev/GamePresentationHarness`: developer-only renderer diagnostics and catalog exploration.
- `__app_modules/games/arcade/server/application`, `__app_modules/games/party-games/server/application` and `__capabilities/gaming/server/application`: use cases, ports, projections, and effects.

`party-games` is the canonical shared-display environment and `/api/v1/gaming` is the Gaming API.

The v2 cutover has no runtime compatibility aliases. `ops:retired/scripts/migrations/gaming-v2.mjs` migrates mounted manifests, durable snapshots, journals, and Party Games configuration with a recoverable backup; it is dry-run unless `--apply` is supplied. Source packages contain no branded experience definition data: themed definitions and assets enter only through mounted authored artifacts.

The dependency direction is `environment → experience → platform`. Experiences may consume environment capabilities (such as buzzers and audio cues) only through injected `gamingServices`; they never import an environment. `architecture.test.js` enforces these boundaries.

Real-time games (Skyline Glider, the Cycle Race, the Piano Side Scroller) share a step runner, frame driver and effect dispatcher; see [real-time kit](realtime-kit.md).

See [taxonomy](taxonomy.md), [kernel and runtime](kernel-and-runtime.md), [authored artifacts](authored-artifacts.md), and [Party Games](party-games.md).

**Emulated arcade play is a separate concern from the Party Games platform
above.** For how the house observes that a game is being played, meters the time,
and ends a session when it runs out, see [arcade game sessions](arcade-game-sessions.md); for
the emulator's boot contract, picture shaders and fault handling, see
[emulator resilience](emulator-resilience.md); for what a console is made of and
how to add one, see [arcade consoles](arcade-consoles.md); for game memory driving the
house (per-ROM memory-map sidecars, bindings, the Home Assistant effect registry), see
[emulator game hooks](emulator-game-hooks.md); for pairing and keeping
a Bluetooth controller connected in the garage, see [controller pairing](controller-pairing.md). For whether a
Shield RetroArch game resumes its last savestate (off by default, opted in per
game), see [RetroArch per-game overrides](retroarch-game-overrides.md).

For chess between two children, one at the piano and one on the kids' tablet, see
[live chess](live-chess.md).
