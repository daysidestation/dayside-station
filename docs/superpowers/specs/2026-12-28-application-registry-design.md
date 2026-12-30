# Application taxonomy, registration and runtime contracts for Dayside Station

December 28, 2026 · Taxonomy, compiled registration and composable runtime contracts agreed. Implementation details proposed for review.

## Intent

Contributors should be able to classify a new experience by how people use it, declare it once beside its owner, and let each runtime discover the parts it needs. The launcher, wordmark, router, screen framework and feature administration must agree. Reviewers must still be able to detect routes that grant more access than intended.

## Application taxonomy

**Widgets are composed. Applets are launched. StationApps can host both.**

| Term | How to recognize it | Examples |
| --- | --- | --- |
| **WebApp** | A browser destination that uses the shared web shell for navigation and identity. It owns its pages and workflows. | Finance, Study, Connect, the root launcher |
| **StationApp** | Owns a dedicated environment, including its startup, input, navigation and session. It can provide capabilities to hosted experiences. | Fitness, Piano, School, generic Screen |
| **Applet** | A host starts it for a task, passes launch parameters and takes control again when the task ends. | Weekly Review, Gratitude, Video Call, CycleGame, ReflexBall |
| **Widget** | A layout places it in a region and controls its lifetime. It can display data, accept input or launch an Applet. | Fitness Weight, Calendar, Coach, Clock |
| **Framework** | Shared infrastructure for rendering, input, data and lifecycle. | Web application framework, screen framework |

Use these names in new architecture discussions and registration contracts. A React component, directory, URL, fullscreen appearance or hardware dependency alone cannot establish the role. A feature is an availability switch that can cover several roles. A module is their code owner. Neither is a fifth application category.

### Who owns the environment?

A **station** is a configured instance of a StationApp. Two rooms can use the same generic Screen application with different menus, layouts, hardware bindings and permitted launches. Adding another instance of an existing type requires configuration alone. Household configuration selects the application and layout, device configuration supplies bindings, and household feature settings control availability. Keep room names, device IDs, schedules and sensor addresses out of manifests and generated registries.

Reserve **ScreenApp** for the concrete general-purpose StationApp that uses the screen framework. Other StationApps may use the same framework or just the services they need. The proposed internal name for today's root **StationApp.jsx** is **LauncherApp.jsx**. Preserve its Dayside Station branding, stable station ID and / route. Treat existing kiosk.mjs paths as compatibility entry points. Kiosk describes deployment. Any file renames are separate migration decisions.

### How to classify a contribution

1. If the experience owns the environment, determine whether that environment is a shared browser shell or a dedicated station.
2. If another experience owns the environment, ask what starts and ends the interaction. A menu, agenda step or remote launch with a return path indicates an Applet. Placement in a layout indicates a Widget.
3. If both apply, declare both presentations under one identity. A single implementation may have separate launch and layout adapters. Give each adapter only its required inputs. A direct URL may use a small host for an Applet. It does not automatically add a WebApp or a launcher tile.

### Worked examples

| Scenario | Ownership and lifecycle |
| --- | --- |
| Family home evening | A configured Screen station runs the agenda. Its Weekly Review step launches the Applet. Exiting returns control to the agenda. The same implementation also supports widget placement and /app/weekly-review. |
| Fitness dashboard | Fitness owns the station and supplies data. The layout composes Weight and Calendar Widgets. Removing a panel leaves the workout session running. |
| Fitness game | Fitness launches CycleGame and supplies the required workout context. Closing the game returns control to Fitness. Sharing a registry with the dashboard does not make the game a dashboard panel. |
| School | School is a StationApp with existing hosted and direct entry points. Keep /school deep links and /app/school working through the same identity. Preserve the separate teacher console. |
| Piano | Piano is a StationApp with a dedicated instrument environment. Preserve its existing widget entry. A MIDI requirement belongs to the presentation that consumes it. The physical port belongs to device configuration. |

Host capabilities describe what a host can supply. Presentation requirements describe what a particular launch or layout needs. The host resolves actual availability at runtime. Show only compatible launch choices, recheck at invocation and explain missing requirements on direct links. Preserve existing degraded modes for optional hardware. A host releases presentation resources on dismissal and retains control of shared devices. Normalize existing exit conventions such as escape, dismiss and clear at the host boundary.

### Menu visibility and disabled features

The proposed compatibility rule keeps menu placement independent of access. Omitting an Applet from a menu only hides that shortcut. Preserve explicit station restrictions wherever they exist, including remote and direct launches targeting that station. A standalone browser launch keeps its own reviewed access boundary. All paths must honor required capabilities, feature switches and authorization.

A disabled feature prevents its presentations from mounting or starting hardware. For a configured Widget, preserve the layout slot and render a quiet unavailable state. Keep sibling panels working. If the disabled presentation owns the entire screen, use the existing feature-off view and its recovery behavior. Keep the configuration unchanged so re-enabling the feature restores the presentation. Test both cases, including a switch changed during use. Treat newly enforced layout checks as an intentional change to verify during migration.

## Runtime contracts

### Approaches

- A universal host object makes every operation easy to find but exposes unrelated services and invites checks for the current environment.
- **Chosen approach.** Compose small capability contracts per presentation. Hosts adapt existing services. A child can run wherever its declared requirements are met. This adds adapter and compatibility tests during migration.
- Separate interfaces for each host preserve today's integrations with less initial work but leave portable children responsible for translating between callers.

### Ownership and delivery

Registration describes requirements. At launch or placement the host supplies the actual services for that instance. An Applet receives lifecycle support and only the additional capabilities it declares. A Widget receives a placement lifetime and only its requested capabilities. A Widget that launches an Applet needs launch permission through navigation. It gains no authority to close the station.

| Contract | Responsibility | Existing integration to preserve |
| --- | --- | --- |
| Lifecycle | Request dismissal, protect pending work, return a result and dispose instance resources | AppContainer, Weekly Review exit paths, FitnessModuleContainer close guards |
| Navigation | Request a launch by stable ID and parameters, restore the caller when it ends | Agenda, screen navigation, standalone history and Fitness menu |
| Input | Deliver scoped actions and release focus | ActionBus, scoped remote controls, keyboard and gamepad adapters |
| Data | Read or subscribe to named sources and unsubscribe | ScreenDataProvider, existing Widget subscriptions |
| Playback | Request playback and observe or release the caller's session | Existing player and queue owners |
| Domain capabilities | Supply narrowly scoped operations such as workout measurements or instrument events | Fitness and Piano providers |

Keep shared behavior contracts portable. Bind them to React at the host boundary. Domain modules own their capability definitions and adapters. Avoid passing a complete Fitness context, a raw device handle, a router or a registry to a portable child. Capability IDs and requirements are data. Their implementations stay with the provider. No general service locator, host-name checks or replacement event bus. Preserve existing device integrations, workout tracking, recording, playback engines and persistence formats.

### Invocation and lifetime

1. Resolve the presentation, validate parameters and check authorization, supervision, feature availability, station restrictions and capabilities before invoking child code. Enforce the same restrictions for menus, deep links, remote launches and layout placement. A missing required capability prevents startup with an actionable reason. Optional capabilities retain documented degraded behavior. Capability availability never grants permission.
2. Create a distinct lifetime for each invocation, even for repeated launches of the same ID. Acquire only its scoped subscriptions and resources. Route a handled input to one active recipient. Restore the previous focus and input scope when a nested Applet closes. Keep independent layout panels alive.
3. Route normal exits through the same host operation, including Back, Escape, remote dismissal and child completion. Coalesce repeated requests while an asynchronous guard runs. Keep the child mounted until its guard resolves. A veto or rejected guard leaves it open with a recovery path. The domain decides whether an incomplete save permits exit. Fitness can require a confirmed final save. Weekly Review can permit exit after its existing finalization timeout or error, preserving the local draft for later recovery. Distinguish permission to close from confirmation of persistence. Ignore late results from an obsolete guard or instance. On success return the result once and restore the caller once.
4. On forced teardown, including access revocation, stop delivery immediately and release resources even if a guard is pending. Invalidate outstanding callbacks, cancel pending work where supported and run registered disposers once, including after partial setup failure. Never report an unacknowledged save as successful. Do not rely on asynchronous work completing during browser shutdown. Loss of a required device follows existing domain recovery policy. A missing optional device does not terminate the host.

A replacement launch is a normal exit. Check eligibility first and wait for the current guard before replacing the child. Cancel the replacement on veto and recheck eligibility before mounting. Reject further replacements as busy while one is pending. A remote command alone cannot force teardown.

Recheck access before returning focus or results. Dispose a revoked caller immediately. A nested Applet may continue only while independently authorized with all required capabilities still available. Otherwise dispose it too. Return focus to the nearest eligible caller or the safe host home. Deliver results only to the original, still-authorized recipient.

The host owns shared devices and session lifetimes. The child owns its domain work and registers cleanup for its own acquisitions. Removing a Weight Widget releases its subscription without ending the workout. Closing a video call releases its media without stopping other station services. A host that lacks a meaningful suspend operation need not implement one.

### Migration and proof

Keep the registration migration independently shippable. First adapt the existing AppContainer, PanelRenderer and FitnessModuleContainer paths. Inspect actual mount sites before reusing WidgetWrapper because panels can render components directly. Translate legacy callbacks at one boundary per path. Keep each child on one exit path during migration and retire the adapter when its last legacy consumer migrates.

Use Weekly Review as the first portable child. Exercise agenda return, layout dismissal and standalone exit, including recording finalization. Use Fitness to prove guarded saves, failed saves, duplicate exits and replacement while a save is pending. Verify that removing one panel leaves sibling subscriptions and the workout intact. Exercise missing and optional capabilities, denied remote launches, focus restoration, forced revocation and partial startup failure. Reuse the same behavioral tests across compatible hosts. A new host must be able to run a migrated child without modifying that child.

Leave method names, type notation, adapter filenames and test harness details to the builder. Add capabilities only for demonstrated consumers. Existing framework services remain the implementation behind these contracts.

## Registration design

The selected direction covers WebApps, StationApps, Applets, Widgets and features. The compiler details and rollout below are proposals. This specification changes no runtime behavior.

## Approaches

- A central frontend registry is easy to browse but still needs a server counterpart. Each new module changes shared code.
- Discovering manifests at runtime keeps edits local but makes startup and deployment sensitive to which files ship. Dynamic routes also defeat the current static route checks.
- **Chosen approach.** Compile owner manifests into small, deterministic outputs at build time. The additional compiler and tests buy static inspection, lazy loading and one place to catch conflicting declarations. Including feature registration removes manual synchronization with the feature catalog.

## Ownership

Discover only exact `__app_modules/<category>/<app>/manifest.yaml` paths and a fixed location for shell-owned declarations under `frontend/src/composition/`. Use the latter for the root launcher, Admin and legacy shell-owned screen tools such as Key Test. Keep genuinely shared feature definitions with their composition owner under `__backend/src/5_composition/`. No catch-all file for module-owned registrations. Discover owners from the repository, with no separate enrollment list.

Use a literal default export, parsed as data without executing module code. Reject unknown fields, expressions, spreads and imports. Each record carries a stable owner ID and a collection of experiences and optional feature declarations. Ownership, app IDs and feature IDs are separate concepts. A module may supply several apps or only a feature. Preserve persisted identifiers even when names differ. Cross-owner references use stable IDs and never import another module's internals.

| Owner of a fact | Declared once | Derived uses |
| --- | --- | --- |
| WebApp | ID, display label, description, icon reference, order, home URL, entry point, additional routes and aliases | Station tiles, switcher, immediate wordmark, home navigation, preload, lazy routes and activity |
| StationApp | Stable ID, label, entry, routes, configuration contract and supported host capabilities | Station type lookup, direct launch and configuration validation |
| Applet presentation | Launch entry, parameter schema, requirements, optional portable participant contract reference and permitted launch modes | Host menus, server definitions, parameter options, launch lookup |
| Widget presentation | Layout key, component entry, layout inputs and required data or services | Layout resolution and host compatibility checks |
| Feature | ID, title, group, order, description, notes, dependencies and coverage of APIs, jobs, services, admin and extra page paths | Admin toggles, disabled pages, scheduler, API and service gating |
| Access contract | Reviewed operations, scopes, gate expectations and grants | Independent checks against the shipped routes and runtime enforcement |

Store the stable ID, label, feature association and default icon once on the experience. A presentation inherits those fields. Reference the same entry when implementations coincide. Preserve legacy keys as aliases. Validate uniqueness in each lookup namespace. Reject two owners claiming the same key. A host advertises its capabilities without enumerating every compatible Applet. Keep menu selection in configuration.

Every app explicitly references a feature ID or declares itself always available at the feature layer. Derive covered web prefixes, external aliases and hosted launch IDs from those references. Keep narrowly scoped coverage such as /media/channels on its own feature. Support explicit route-level coverage where the app contains multiple features. Preserve existing prefix semantics and all overlapping restrictions. Reject ambiguous assignments. Existing settings, default-on semantics, explanatory text and exclusions for shared infrastructure stay intact. Household choices and session data remain runtime inputs.

## Example and behavior

Home Line owns the homeline feature, the connect WebApp, and the videocall and screen-view Applets. Its web home is /connect. Calls uses /connect/call and /connect/call/:dst. The /call alias mounts the picker at the original address and retains its native shortcut and legacy activity ID. The feature also covers /share/screen, a separate utility. Disabling Home Line hides Connect in both launchers and blocks all those paths and screen entries. No second list of Home Line apps belongs in the feature catalog.

Model redirect aliases separately from same-component aliases. Preserve /finance redirecting to /finances, /budget rendering Finance, and the showrunner ID behind Showtime. Resolve the current app by the matched route, including aliases, with specific routes ahead of the root. Keep the root launcher in the switcher and out of its own tile grid. Allow explicit navigation order with stable ID tie breaking. Preserve current labels, icon sources, responsive layout, session filtering and immediate wordmark changes.

## Compilation and boundaries

1. A Node tool under `tools/scripts/` validates input, resolves references and builds one normalized model. Report the owner, field and conflicting file. Validate IDs within each namespace, home and alias uniqueness, equivalent parameter patterns, overlap with reserved routes, redirect cycles, feature references, and entry and icon exports. Permit intentional parent and child matches. Restrict references to approved owner entry points, shell adapters and portable contracts. Never interpolate arbitrary expressions into generated code.
2. Emit a lightweight browser directory and separate lazy import tables with literal specifiers. Generate static JSX for registered top-level app routes using a small set of shell-owned wrapper templates. Keep utility routes, setup, providers, nested app navigation and special shell logic such as StationEntry in their existing owners. A route may reference a reviewed shell adapter. It cannot inject JSX. Keep app code out of the launcher bundle.
3. Emit separate StationApp, Applet and Widget lookups from the same model. Emit portable launch definitions and IDs, with browser-only icons, participant bindings and lazy loaders separate. Keep current public import paths and lookup functions as adapters. Preserve parameter providers and launch semantics. Emit the backend FEATURES data in the current shape and order. Backend outputs contain no React, icon imports or frontend modules. Browser outputs contain no server internals or grants. Load Fitness-specific components only when their host or presentation needs them.
4. Generate readable, checked-in artifacts with a generated-file warning and no timestamps or absolute paths. A single command regenerates them atomically and removes obsolete owned outputs. Run it before builds and on manifest changes during development. Run a read-only comparison in CI and pre-push before any regeneration. Verify clean-checkout tests and production packaging use identical outputs. No production directory scanning or runtime code generation.

## Access and independent verification

Keep `frontend/api.contract.yml`, backend access policy, grants and permission review independent. The framework chooses a wrapper from reviewed access metadata for each route. Require a matching contract before emitting a route. Reject missing, unsupported or ambiguous gates. Preserve the existing differences between public Home Line, phone services, legacy grants and scoped sessions. Centralize launcher visibility in the existing session-aware selector, with policy decisions owned by access code. Hiding a tile confers no protection.

Extend `frontend/scripts/browser-route-inventory.mjs` to follow only the verified generated route binding mounted inside the real setup boundary. Inspect the literal JSX and actual wrapper imports used by the build. React Router must receive Route elements or fragments. Reject opaque expressions, shadowed bindings, duplicate mounts and unmounted output. Preserve nested Admin inspection. Compare observed routes with independently reviewed operations. Keep activity coverage and owner-entry checks independent too. Mutation tests must catch a removed gate, changed grant, bypassed setup, and an undeclared route even when the generated catalog claims all is well.

## Compatibility and acceptance

The current SCREEN_APP_IDS, SCREEN_APP_DEFINITIONS, screenApps feature field and frontend/src/lib/appRegistry.js describe the existing AppContainer launch inventory. Preserve their public shapes as derived views over eligible presentations, including School. Keep this inventory distinct from the set of station types and from the layout registry. The current registry name is insufficient to classify an entry.

Preserve frontend/src/composition/screens/widgets/builtins.js bindings and the Fitness registry in __app_modules/wellness/fitness/browser/index.js through adapters while migrating. Keep legacy IDs, namespaced keys, existing game gates, menu metadata and device activity behavior. Resolve each old ID to one owner. Preserve /screen and /screens routes, Fitness and Piano deep links and every valid existing configuration.

- Verify two unrelated station configurations run the same ScreenApp with different layouts and launch choices, without changing code or compiled artifacts.
- Verify Weekly Review exits to its caller in agenda, layout and standalone contexts. Confirm School and Piano retain multiple entry points without duplicate identities.
- Verify a Fitness Widget can unmount without ending the workout. CycleGame launches only with its required context and existing gates. An incompatible host cannot launch it by bypassing a menu.

## Migration sequence

- Capture a baseline of current launcher order and visibility, route behavior, screen definitions, participant launches and feature coverage. Record intentional differences separately. No new apps, permissions, feature switches, URL changes, runtime plugin installation or UI redesign.
- Pilot Home Line with WebApp, Applet and feature outputs. Follow with Fitness and Weekly Review to exercise station hosting, layout and dual presentations. Migrate remaining declarations in small batches. During migration combine only disjoint sets and reject dual ownership. Remove handwritten rows in the same change as each migration. Retire temporary merging when the baseline is covered.
- Compare the actual route inventory, launcher outcomes for guest, legacy and scoped sessions, and enabled and disabled features against the baseline. Test deep links, native shortcuts, redirects, device activity, server screen options and lazy loading. Verify production builds and mobile and desktop Station navigation.
- Add a fixture module with a WebApp, StationApp, dual Applet and Widget presentation, and feature switch. Its registration should require only the owner manifest plus independently reviewed access and coverage evidence. Removal must leave no stale entries. Prove that changing discovery order produces byte-identical output and that invalid input leaves the last valid artifacts intact.
- Document adding, renaming and retiring an app, including preserving old links and IDs. Leave parser library, generated filenames, test fixture layout and migration batch sizes to the builder.
