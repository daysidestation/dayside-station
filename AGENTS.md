# Agent Instructions

## Publishing changes

Never open or submit pull requests. Commit and push authorized changes directly to `main`. If a push is blocked, report the blocker without opening a pull request.

## Image assets

Store image assets in the mounted media library under `media/img/`. Use `/api/v1/static/img/` URLs in code. Keep image files and previews out of the source tree and the data directory.

## Where to start

- **Installing Dayside Station** (setting up a server for someone): follow [`__docs/runbooks/installation.md`](./__docs/runbooks/installation.md). It links to the [starter configuration](./__docs/configuration/starter/README.md) and the [integration checklist](./__docs/runbooks/install-integrations.md) at the steps that need them.
- **Changing the code** — Start with the [contributor rules](./__docs/reference/core/governance.md). Follow every row your change touches, run the owner tests and `npm run governance`, and report any remaining warnings or unverified behavior. See [CLAUDE.md](./CLAUDE.md) for project context.
