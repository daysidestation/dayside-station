# Dayside launcher UX brief

The launcher serves a household member starting an app, a person turning the current browser into a station, and an administrator checking equipment. The owner requires separate **Web Apps**, **Station Apps** and **Device Fleet** tabs. Preserve these exact labels. Keep applets and widgets out of both launch and preference lists. Device Fleet stays admin-only. Household and Launcher settings are subordinate views, not additional tabs.

## Direction proposed for review

Keep AppChrome, the Dayside lockup, its standard content width, the launcher theme and the shared phone navigation. Give selection a non-color cue. Move routine status beside the current heading, suppress placeholder household names and show errors with their next action. Preserve the guest sign-in flow and screen trial shortcut. Normal status must not take a separate desktop row.

Web Apps is a compact launch grid with recognizable icons, visible stars and restrained secondary copy. Station Apps explains where the action happens and keeps the same launch mechanics. Four choices can occupy a single row. Distinguish Health from Fitness and Study from School through accurate actions. Keep existing order within the starred and unstarred groups as defined by the current preference model.

Device Fleet is a searchable inventory grouped by device type. Give connection, activity and last contact separate meanings. Avoid inferring a fault from missing telemetry. Leave command execution in Admin. Keep server details after the inventory.

Household is a compact strip of authorized destinations below Web Apps. Give incomplete setup a direct next step. Launcher settings keeps the existing preference model and offers immediate, reversible changes. Keep guest preferences separate from signed-in people. No new backend or identity changes.

Use the supplied December 28 critique as problem evidence. The per-view acceptance rules travel with the [implementation plan](../plans/2026-12-28-launcher-ux.md). Compare each before and after on desktop and phone, including both color schemes. Do not publish household screenshots, names, identifiers or machine details.

## Destination language

Home is the automation interface, including Home Assistant in this installation. Admin covers system configuration. Connect is communication across the household. Feed is for news and reading. Finance covers budgets and future planning. Life supports goals, personal growth and lifestyle planning. Showtime is the host's control surface. Study is self-directed, structured engagement with content and follow-through. Its copy should express intention and accountability without implying enrollment. Preserve Auto, Health, Media and Notes. The plan's copy contract supplies the proposed exact sentences.

## Authoritative application data

Use a single compiled registry assembled from version-controlled owner YAML. Each experience declares its stable id, displayed label, kind, home route, icon, description, order, entry and route bindings once. Preserve multiple roles for an experience. Browser code owns the implementation, access checks and typed import resolution. Operator settings remain separate. Convert the existing registration reader once, preserving its schema, instead of adding a competing registry. This changes the earlier registry proposal's source syntax and requires coordination with its implementation branch.
