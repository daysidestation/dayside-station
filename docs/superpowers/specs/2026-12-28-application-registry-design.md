# Application registration for Dayside Station

December 28, 2026 · Proposed for approval

## Intent

A contributor adding a WebApp, ScreenApp or household feature should declare its identity and wiring once, beside its owner. Station, the wordmark, the router, the screen host and feature administration should agree automatically. A contributor reviewing access must still be able to detect a route that grants more access than intended.

The chosen scope covers all three kinds of registration. The following file conventions, compiler structure and rollout are proposed implementation decisions.

## Approaches

- A central frontend registry is easy to browse but still needs a server counterpart. Each new module changes shared code.
- Discovering manifests at runtime keeps edits local but makes startup and deployment sensitive to which files ship. Dynamic routes also defeat the current static route checks.
- **Chosen approach.** Compile owner manifests into small, deterministic outputs at build time. The additional compiler and tests buy static inspection, lazy loading and one place to catch conflicting declarations. Including feature registration removes manual synchronization with the feature catalog.

## Ownership

Discover only exact `__app_modules/<category>/<app>/manifest.mjs` paths and a fixed location for shell-owned declarations under `frontend/src/composition/`. Use the latter for Station, Admin and legacy shell-owned screen tools such as Key Test. Keep genuinely shared feature definitions with their composition owner under `__backend/src/5_composition/`. No catch-all file for module-owned registrations. Discover owners from the repository, with no separate enrollment list.

Use a literal default export, parsed as data without executing module code. Reject unknown fields, expressions, spreads and imports. Each record carries a stable owner ID and optional collections of web apps, screen apps and features. Ownership, app IDs and feature IDs are separate concepts. A module may supply several apps or only a feature. Preserve persisted identifiers even when names differ. Cross-owner references use stable IDs and never import another module's internals.

| Owner of a fact | Declared once | Derived uses |
| --- | --- | --- |
| Web app | ID, display label, description, icon reference, order, home URL, entry point, additional routes and aliases | Station tiles, switcher, immediate wordmark, home navigation, preload, lazy routes and activity |
| Screen app | ID, label, parameter schema, optional icon, lazy entry and optional portable participant contract reference | Screen menus, server definitions, parameter options, launch lookup |
| Feature | ID, title, group, order, description, notes, dependencies and coverage of APIs, jobs, services, admin and extra page paths | Admin toggles, disabled pages, scheduler, API and service gating |
| Access contract | Reviewed operations, scopes, gate expectations and grants | Independent checks against the shipped routes and runtime enforcement |

Every app explicitly references a feature ID or declares itself always available at the feature layer. Derive covered web prefixes, external aliases and screen IDs from those references. Keep narrowly scoped coverage such as /media/channels on its own feature. Support explicit route-level coverage where the app contains multiple features. Preserve existing prefix semantics and all overlapping restrictions. Reject ambiguous assignments. Existing settings, default-on semantics, explanatory text and exclusions for shared infrastructure stay intact. Household choices and session data remain runtime inputs.

## Example and behavior

Home Line owns the homeline feature, the connect WebApp, and the videocall and screen-view ScreenApps. Its web home is /connect. Calls uses /connect/call and /connect/call/:dst. The /call alias mounts the picker at the original address and retains its native shortcut and legacy activity ID. The feature also covers /share/screen, a separate utility. Disabling Home Line hides Connect in both launchers and blocks all those paths and screen entries. No second list of Home Line apps belongs in the feature catalog.

Model redirect aliases separately from same-component aliases. Preserve /finance redirecting to /finances, /budget rendering Finance, and the showrunner ID behind Showtime. Resolve the current app by the matched route, including aliases, with specific routes ahead of the root. Keep Station in the switcher and out of its own tile grid. Allow explicit navigation order with stable ID tie breaking. Preserve current labels, icon sources, responsive layout, session filtering and immediate wordmark changes.

## Compilation and boundaries

1. A Node tool under `tools/scripts/` validates input, resolves references and builds one normalized model. Report the owner, field and conflicting file. Validate IDs within each namespace, home and alias uniqueness, equivalent parameter patterns, overlap with reserved routes, redirect cycles, feature references, and entry and icon exports. Permit intentional parent and child matches. Restrict references to approved owner entry points, shell adapters and portable contracts. Never interpolate arbitrary expressions into generated code.
2. Emit a lightweight browser directory and separate lazy import tables with literal specifiers. Generate static JSX for registered top-level app routes using a small set of shell-owned wrapper templates. Keep utility routes, setup, providers, nested app navigation and special shell logic such as StationEntry in their existing owners. A route may reference a reviewed shell adapter. It cannot inject JSX. Keep app code out of the launcher bundle.
3. Emit screen definitions and IDs as portable data, with browser-only icons, participant bindings and lazy loaders separate. Keep current public import paths and lookup functions as adapters. Preserve parameter providers and launch semantics. Emit the backend FEATURES data in the current shape and order. Backend outputs contain no React, icon imports or frontend modules. Browser outputs contain no server internals or grants.
4. Generate readable, checked-in artifacts with a generated-file warning and no timestamps or absolute paths. A single command regenerates them atomically and removes obsolete owned outputs. Run it before builds and on manifest changes during development. Run a read-only comparison in CI and pre-push before any regeneration. Verify clean-checkout tests and production packaging use identical outputs. No production directory scanning or runtime code generation.

## Access and independent verification

Keep `frontend/api.contract.yml`, backend access policy, grants and permission review independent. The framework chooses a wrapper from reviewed access metadata for each route. Require a matching contract before emitting a route. Reject missing, unsupported or ambiguous gates. Preserve the existing differences between public Home Line, phone services, legacy grants and scoped sessions. Centralize launcher visibility in the existing session-aware selector, with policy decisions owned by access code. Hiding a tile confers no protection.

Extend `frontend/scripts/browser-route-inventory.mjs` to follow only the verified generated route binding mounted inside the real setup boundary. Inspect the literal JSX and actual wrapper imports used by the build. React Router must receive Route elements or fragments. Reject opaque expressions, shadowed bindings, duplicate mounts and unmounted output. Preserve nested Admin inspection. Compare observed routes with independently reviewed operations. Keep activity coverage and owner-entry checks independent too. Mutation tests must catch a removed gate, changed grant, bypassed setup, and an undeclared route even when the generated catalog claims all is well.

## Migration and acceptance

- Capture a baseline of current launcher order and visibility, route behavior, screen definitions, participant launches and feature coverage. Record intentional differences separately. No new apps, permissions, feature switches, URL changes, runtime plugin installation or UI redesign.
- Pilot Home Line through all outputs. Migrate remaining WebApps, ScreenApps and features in small batches. During migration combine only disjoint sets and reject dual ownership. Remove handwritten rows in the same change as each migration. Retire temporary merging when the baseline is covered.
- Compare the actual route inventory, launcher outcomes for guest, legacy and scoped sessions, and enabled and disabled features against the baseline. Test deep links, native shortcuts, redirects, device activity, server screen options and lazy loading. Verify production builds and mobile and desktop Station navigation.
- Add a fixture module with a web app, screen app and switch. Its registration should require only the owner manifest plus independently reviewed access and coverage evidence. Removal must leave no stale entries. Prove that changing discovery order produces byte-identical output and that invalid input leaves the last valid artifacts intact.
- Document adding, renaming and retiring an app, including preserving old links and IDs. Leave parser library, generated filenames, test fixture layout and migration batch sizes to the builder.
