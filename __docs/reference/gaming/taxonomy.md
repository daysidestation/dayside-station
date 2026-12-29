# Gaming Taxonomy

This taxonomy is mutually exclusive at the ownership level and collectively covers the in-scope gaming system. JavaScript emulation and RetroArch remain outside this architecture.

| Layer | Owns | Does not own |
|---|---|---|
| Experience package | Ruleset reference, portable manifest, projections, presenters, authored content schema | Device policy, household paths, session storage |
| Gaming platform | Session protocol and client, deterministic commands/events, authority, persistence, common mechanics, UI primitives, normalized input, normalized results | Game-specific phases, presentation, or scoring policy |
| Surface environment | Launch policy, input adapters, kiosk/screen layout, local recovery, surface-specific presenter selection | Canonical rules or cross-surface results |
| Party Games | Shared-display launch flow, team setup, buzzers, injected surface capabilities, host/verifier companions, party effects | Experience-specific presentation, Piano pedagogy, School course sequencing |
| Piano | MIDI interaction, kiosk lifecycle, piano-specific challenges and progression | Party host policy or generic score storage |
| School | Course sequencing, assignment/evidence policy, embedded mini-game lifecycle | Game authority internals or party equipment |
| Real-time kit | Fixed-step runner, frame driver, tick lerp, effect dispatcher, run roles, game-achievement announcement (Tier 1), scroller geometry (Tier 2). See [realtime kit](realtime-kit.md) | Game rules, state shapes, phases, checkpoints, flight/jump dynamics |
| Presentation | Sprite/tile catalogs, scene compilation, animation, rendering, semantic presentation actions | Game state mutation, scoring, authorization |
| Deployment data | Mounted definitions, manifests, media, environment configuration, durable sessions | Source-code behavior |

## Canonical concepts

- A **game** is deterministic rules plus authored definition data.
- An **experience** is the portable product unit: game, supported surfaces, presenters, projections, and result contract.
- A **surface** is where an experience is launched: `piano`, `school`, `party-games`, or `developer`.
- An **environment** is deployment and interaction policy surrounding a surface. Party Games is an environment; Jeopardy is an experience.
- An **authority mode** determines who commits state: `remote`, `checkpointed-local`, or `ephemeral`.
- A **presenter** is the required playable UI. A renderer embedding is optional decoration or spatial presentation and must have a presenter fallback.
- A **result** is the normalized terminal envelope consumed across surfaces.

## Where each game lives

| Game or surface | Owner |
|---|---|
| Generic Gaming launcher | Developer harness at `/dev/gaming`; not in the public app catalog |
| Presentation demos | `frontend/src/dev/GamePresentationHarness`, over the shared presentation runtime |
| Jeopardy, Activity Party, Charades, Dice, Selector | Party Games experiences on the common platform |
| Card Battle | Portable Piano + developer reference experience; Presentation V2-compatible with fallback |
| Chess | Shared rules/mechanics with Piano and School surface presenters |
| Checkers and Connect Four | Shared rulesets, played on the Piano |
| Rubik's Cube | Shared ruleset, played in School |
| School mini-games | School-owned orchestration consuming portable experiences and normalized results |
| Emulation / RetroArch | Outside this architecture |

## Rules that keep it shared

1. State surface and authority compatibility in manifests and launches.
2. Keep production experiences independent of Party Games, Piano, School, and developer harnesses.
3. Share teams, scores, turns, rounds, deadlines, and results only where they mean the same thing in each game.
4. Keep Presentation optional, projection-only, semantic-intent-driven, and fail-open.

## Dependency rule

The source dependency direction is `environment → experience → platform`:

- Environments select and mount compatible experiences and provide surface capabilities.
- Experiences own their game-specific presentation and depend only on the common platform and shared contracts.
- The platform depends on neither environments nor experiences.
- Cross-cutting capabilities such as buzzers and audio are injected through `gamingServices`; an experience does not import Party Games, Piano, School, or a developer harness.
