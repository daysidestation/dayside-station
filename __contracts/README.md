# API contract registry

For other boundaries, see the [governance catalog](governance.yml), the [record registry](records.yml) and the [check and repair guide](../__docs/reference/core/governance.md).

**Edit the API where it lives.** Each owning module declares its operations, permissions and documentation metadata in `api.contract.yml`. [api.manifest.yml](api.manifest.yml) tells the loaders where to find those files and their supporting guides.

If you're adding an operation to an existing owner, follow its `source` path and edit that file. The registry entry stays the same. For example, NFC tag operations belong to [device dispatch](../__capabilities/device-dispatch/api.contract.yml).

## When to edit the registry

Change the index when you add, move or remove an owner contract or guide. Keep the file and its index entry in the same commit. This excerpt shows how the two lists work.

```yaml
version: 1
guides:
  - id: guide.inspect-tags
    path: __docs/reference/api/guides/inspect-tags.md
contracts:
  - owner: __capabilities/device-dispatch
    source: __capabilities/device-dispatch/api.contract.yml
```

- Paths start at the repository root. Each contract entry contains exactly `owner` and `source`. The source must be `<owner>/api.contract.yml`, and the file's own `owner` must match.
- The [registry loader](../__backend/src/0_system/config/apiRegistry.mjs) accepts `__app_modules/<group>/<module>`, `__capabilities/<name>`, `__backend`, `frontend` and `tools`. Register each owner once, regardless of how many operations it exposes.
- Give each guide a stable ID and point it to its Markdown file. Reference the ID from the operation's `documentation.guide` field. See the [guide authoring standards](../__docs/reference/api/authoring/style.md).

## Check your change

Use the [API contributor reference](../__docs/reference/api/README.md) for worked examples and the exit checklist. The [contract schema](../__backend/src/5_composition/access/apiContract.schema.json) defines the fields for each owner file.

After committing an owner change locally, run the registry tests from the repository root. They compare the working registry with files tracked at `HEAD`, so an uncommitted new contract can appear missing.

```sh
npm run test:file -- scripts/access/apiRegistry.test.mjs
```

Registration alone doesn't mount a route, grant access or publish documentation. Follow the [contract playbook](../__docs/runbooks/api-contract-playbook.md) to compare declarations with mounted behavior and verify documentation. See [IAM enforcement](../__docs/reference/iam/api-contracts.md) for runtime access decisions.

For the operation inventory, open **Admin → Access → Actions** (`/admin/access/actions`) on your station. **API Explorer** (`/admin/developer/api-explorer`) shows HTTP details available to your signed-in account.
