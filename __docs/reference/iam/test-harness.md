# Test-harness roles

[Identity and access management](README.md) · [Permission matrix](permission-matrix.md) · [Enforcement](enforcement.md)

A test sometimes has to put the application into a state no user could reach in a reasonable time, or move the clock past midnight, or act as two people at once. The harness roles allow that. They can do almost anything, so they exist only inside an installation made of invented data.

## The fence

Permissions play no part in keeping these roles out of a real house. The [fence](../../../__backend/src/0_system/boot/syntheticFence.mjs) does, before any policy is read. All of the following must hold, or the server refuses to start:

1. `DAYSIDE_ENV` is exactly `test`, `staging` or `rehearsal`. Unset, unknown and `production` values fail.
2. The data folder carries a marker that the fixture generator wrote for that very folder. A copied marker names another folder and fails.
3. The run key is a private file outside the data folder, and it is the key the marker was written for.
4. The harness address is on loopback.
5. The process started with outbound capture, so nothing it sends leaves the machine.

An installation with no harness settings skips all of this. It loads no harness code, mounts no harness endpoint and refuses run tokens and personas.

This is the one deliberate exception to the rule that no tier overrides a mandatory boundary. The exception is safe because every record behind the fence is invented.

## The roles

| Role | Capability | What a run can do |
| --- | --- | --- |
| `oculusDei` | `read` | Read state, files, databases, logs, metrics, captured effects and its own audit |
| `spiritusDei` | `write` | Put a state machine into a state, set a feature, plant a file |
| `manusDei` | `execute` | Run a job or a registered function |
| `incarnatioDei` | `impersonate` | Sign in as a member |
| `angelusDei` | `inject` | Send a notification, a webhook or an event |
| `tempusDei` | `clock` | Freeze, set, advance and resume the clock |
| `verbumDei` | `provision` | Ask for a permit to build another test installation |
| `opusDei` | none of its own | All seven above. The audit names the one that was used |

The ordinary access service decides every request and writes the audit row. Each row has the run ID, the real actor (the harness principal), the effective actor (the persona) and the capability. Household policy refuses these role names.

A run token lasts four hours at most, on the real clock, whatever the test clock says. Revoking a run also ends its personas.

## Write a test

```js
const one = await createInstallation({ name: 'lesson', configure: harnessHousehold });
await enforceAccess(one); // optional: require a permission on every route
await withInstallation(one, async client => {
  const run = client.run(mintRunToken(one, { roles: ['opusDei'] }).token);
  await run.clock({ op: 'freeze', to: '2027-03-01T22:00:00Z' });
  const parent = (await run.persona('parent')).body.token;
  await client.app('/api/v1/calendar/events', { token: parent });
  await run.clock({ op: 'advance', by: '3 hours' });
});
removeInstallation(one);
```

The [runner](../../../scripts/harness/installations.mjs) builds each installation in a folder of its own with free ports, so runs can go side by side. The [household fixture](../../../scripts/harness/household.mjs) has two adults who can sign in, a child who cannot, a daily job, a chat bot and an approval type. The [installed scenario](../../../tests/isolated/api/access/testHarness.test.mjs) uses every role and is the best example to copy. It takes about four minutes and needs:

- Linux with Python 3 and libseccomp, and no `/.dockerenv` file: the server reads that as the production container and ignores the test folder. Inside a container, rename it first.
- `npm ci --legacy-peer-deps` in the root, `__backend` and `frontend`, with install scripts allowed: the server loads the compiled `canvas` package.
- A built `frontend/dist`. Without it the pages cannot be listed and enforcement stays off.

- **Personas** have exactly the member's own access. `persona('admin', { strong: true })` counts as a passkey sign-in, which administration needs. `elevate` adds harness roles the run already holds.
- **State** goes through the domain's own checks and answers 422 when a real user could never reach it. `raw: true` skips the checks, to plant broken data on purpose.
- **Effects** are written down and stopped: notifications, connections, datagrams and helper programs. Read them with `run.call('GET', 'effects')`.
- **`enforceAccess`** starts the server once to list its routes, publishes that list as the reviewed release and gives owners the proposed first policy. It adds about 35 seconds.

### Run the installed Access tests

The `installed-access` Vitest project runs the harness, decision trace and
warning mode tests in separate processes. Each installer sets its file
creation mask before creating the stores. Node worker threads cannot change
that mask. The usual test command selects the right pool automatically.

```bash
npm run test:file -- --project installed-access --maxWorkers=1 --no-file-parallelism
```

## Time

`advance` walks through the time it skips. Timers and jobs that fall due on the way run in order, each at its own moment. It stops after 200,000 steps, which is about four months with the one-minute approvals check. `set` and `freeze` with a time jump there without running what was skipped. Elapsed-time measures never jump. Logs carry both the real and the simulated time.

A browser has its own clock. `run.followBrowserClock(page)` sets a Playwright page to the installation's. Tokens signed by an outside provider, TLS certificates and file times cannot be moved.

Code follows the test clock only when it is given one. Take it as a dependency (`now = () => new Date()` is fine as a default) and pass the installation's clock from composition. `npm run audit:layers` counts the direct reads that remain in the application layer under `apps-no-ambient-clock`, and fails when a file adds one. Lower the number in `tools/scripts/audit-baseline.json` as areas are converted.

## Build one installation from another

A run with `verbumDei` asks its own server for a permit. The permit names one installation, works once and lasts five minutes. The runner checks it and does the building, as ordinary processes on the same machine. A production installation cannot give a permit, and what the runner builds is always a test installation.

The runner also writes a Compose file for each installation and [checks it](../../../scripts/harness/compose.mjs) before use. The file may mount only the test folder, must use a private network, may not name devices or privileged options, and opens ports on loopback only. Nothing here can start or change a deployment.
