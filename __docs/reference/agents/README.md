# Agent Framework

The agent framework hosts AI agents that respond to user input through a unified runtime, tooling layer, memory model, observability surface, and HTTP wire. Each agent contributes its domain — tools, prompts, dependencies — and inherits everything cross-cutting from the framework.

The framework supports any number of agents in a single deployment. Agents range from purely conversational (concierge, health coach) to scheduled or workflow-driven (assignments). All agents share the same lifecycle, the same transcript format, the same chat surface, and the same HTTP wire options.

## What the framework provides

- **Lifecycle.** A turn loads working memory, assembles the system prompt, executes through the runtime, captures a transcript, and saves memory. The agent contributes only its domain logic — tool implementations, prompt content, dependencies.
- **Tooling.** Tools are grouped into bundles. The runtime wraps each tool through a decorator chain that injects user identity, enforces a per-turn call limit, records every call to the transcript, and (optionally) gates execution behind a policy. New cross-cutting behaviors plug in as additional decorators without touching agents.
- **Memory.** A typed working-memory state with TTL support persists per agent per user, for tools and assignments. It loads at turn start and saves at turn end. Conversation memory is separate and belongs to the runtime ([Memory model](architecture.md#memory-model)).
- **Observability.** Every turn produces a JSON transcript with the input, system prompt, model output, every tool call (arguments, result, latency), errors, and usage. Transcripts are date-sharded under a per-agent directory.
- **HTTP.** Each agent exposes its capability through one or more wire formats. The native wire delivers JSON and Server-Sent Events for in-app callers. The OpenAI-compatible wire serves voice satellites and any other consumer that speaks the OpenAI Chat Completions protocol.
- **Frontend.** A single chat component renders any agent. Per-agent customization (mention adapters, message decorations) is configured by the consumer; the rendering, streaming, markdown, and tool-call attribution are shared.

## Admin agent detail

Agent details share Overview. Health Coach’s literal route supplies its agent
ID and composes the Health Coach configuration and dashboard panels; dynamic agent
routes use their route ID and omit those tabs. Unsupported `#config` and `#dashboards` links resolve to Overview.

## Where to read next

- **[Architecture](architecture.md)** — turn lifecycle, prompt composition, tool decorator chain, memory model, transcript format, HTTP wire formats, frontend chat surface.
- **[Patterns](patterns.md)** — reusable patterns for domain adapters, user models, baseline annotations, and reasoning rails. Read this if your agent needs to reason over domain data.
- **[Extending](extending.md)** — what's required to add a new agent. End-to-end checklist: agent class, tools, prompts, dependencies, registration, HTTP mount, optional frontend.

## Where it lives

- Agent framework: `__capabilities/agent-runtime/server/application/framework/`
- Concrete agents: with the app that owns the domain, for example `__app_modules/wellness/health/server/application/agents/health-coach/`, `__app_modules/personal/life/server/application/agents/lifeplan-guide/`, `__app_modules/household/concierge/server/application/ConciergeAgent.mjs`. `git grep "extends BaseAgent"` lists them all.
- Mastra runtime adapter: `__capabilities/agent-runtime/server/adapters/`
- HTTP mount: `__capabilities/agent-runtime/server/api/`
- Frontend chat surface: `__capabilities/agent-runtime/browser/chat/`
- Per-agent frontend wrappers: in the owning app, for example `__app_modules/wellness/health/browser/CoachChat/` and `__app_modules/personal/life/browser/views/coach/CoachChat.jsx`
- Transcripts: `<media-dir>/logs/agents/<agentId>/<YYYY-MM-DD>/<userId>/`
