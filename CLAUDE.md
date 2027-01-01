# Dayside Station project context

Start code changes in the [contributor rules](./__docs/reference/core/governance.md). Select all affected contracts, follow their examples and check instructions, and include the results and limits in your handoff.

- Read the [project context](./__docs/ai-context/project-context.md) for environment settings, development, deployment, logging, and test procedures. Environment values live in local configuration.
- Use the [contributor map](./__docs/reference/core/project-layout.md) for ownership and entry points. Follow the [DDD reference](./__docs/reference/core/layers-of-abstraction/ddd-reference.md) when changing server boundaries.
- Follow the [API contract playbook](./__docs/runbooks/api-contract-playbook.md) when adding, changing or retiring a registered API operation.
- Keep credentials and household data in the external configuration directories. For development ports, check the local settings before starting a server.
- You find it, you fix it. When a test, check or bug turns up broken, fix its cause as part of the work, even if it was broken before you started. "It already failed on main" is not a reason to leave it.
