# Shared backend

Backend code that belongs to no single application or capability. Read these first:

- [Project layout](../../__docs/reference/core/project-layout.md): who owns what, and where to start
- [DDD reference](../../__docs/reference/core/layers-of-abstraction/ddd-reference.md): which layer may import which

| Folder | Holds |
|---|---|
| `0_system/` | Configuration, logging, HTTP and filesystem helpers |
| `1_adapters/` | Shared implementations of application ports |
| `1_rendering/` | Shared renderers |
| `2_domains/` | Shared rules without I/O |
| `3_applications/` | Shared use cases and their ports |
| `4_api/` | Shared routes, middleware and request parsing |
| `5_composition/` | Builds everything and connects it |

New feature code goes under its owner in `__app_modules/` or `__capabilities/`. `npm run audit:layers` and
`npm run audit:owners` check the boundaries.
