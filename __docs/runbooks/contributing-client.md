# Build a browser view with shared UI and capabilities

[Contributor guide](../reference/core/governance.md) · [Webapp design system](../reference/frontend/design-system.md) · [Loading shapes](../reference/core/loading-shapes.md)

Suppose Study needs to show how many sources someone can read. The app already
knows who is signed in, the content capability owns the data and the shared UI
library knows how to show a slow or failed request. Reuse all three.

## Choose the owner and the interface

| Change | Start here |
| --- | --- |
| A view in one app | Put it in that app's `browser/` directory. Pass existing data and callbacks down. Let the app own navigation, identity and writes. |
| A control, dialog or layout | Look in [the shared UI exports](../../frontend/src/lib/ui/index.js) first. Use `Button`, `Select`, `Sheet` or `AppChrome` where they fit. On the third use of a repeated pattern, extract it into the library with a test and a [gallery example](../../frontend/src/dev/DsGallery/DsGallery.jsx). |
| An existing API | Check the owner's `api.contract.yml` for the method, address, permission, responses and publication status. Follow [the API recipe](contributing-api.md) if you need to change that contract. |
| A shared behavior owned elsewhere | Find the browser file in the [owner entry policy](../../tools/scripts/owner-entry-policy.mjs) and check its named exports. See the presentation example below. |

## Read an existing API and render the result

In [StudyApp.jsx](../../__app_modules/learning/study/browser/StudyApp.jsx), `Dashboard`
reads `GET /api/v1/content/study/catalog`. Search the [content contract](../../__capabilities/content-catalog/api.contract.yml)
for `content-catalog.study.catalog`. The expanded GET operation ID is
`content-catalog.study.catalog.get`. It requires a signed-in person with the household
`content.read` grant. A successful response has a `sources` array. This experimental
operation is withheld from publication. Use a mock for the example.

The existing read uses the [shared GET hook](../../frontend/src/lib/hooks/useApiResource.js)
and Study's [refusal policy](../../__app_modules/learning/study/browser/dashboard/useStudySource.js).

```jsx
const catalog = useApiResource('/api/v1/content/study/catalog', {
  dedupe: false, clearDataOnError: accessDenied,
});
```

Pass that result to `<SourceCount catalog={catalog} />` under the same session key.
Put `SourceCount.jsx` beside `StudyApp.jsx`. In `Dashboard`, pass
`sourceCount={<SourceCount catalog={catalog} />}` to `StudyShell`. Add
`sourceCount` to the shell's destructured props and render `{sourceCount}`
inside `AppChrome`. The shell ignores unnamed children. Keep a single reader.

```jsx
import { DataSlot, SkeletonText, dataOutcome } from '@/lib/ui';
import { accessDenied } from './dashboard/useStudySource.js';

function CountShape() {
  return <p aria-hidden="true"><SkeletonText width="15ch" /></p>;
}

export function SourceCount({ catalog }) {
  const { data, loading, error, reload, revalidating } = catalog;
  const sources = data?.sources;
  return (
    <DataSlot componentId="Study" regionId="sourceCount" name="study sources"
      outcome={dataOutcome({ data: sources, loading, error })}
      placeholder={CountShape} empty={<p>No sources yet.</p>}
      refreshing={revalidating || (loading && sources != null)} refreshFailed={!!error && sources != null}
      refused={accessDenied(error) ? 'Study sources are unavailable.' : null}
      onRetry={reload}>
      <p>Sources: {sources?.length}</p>
    </DataSlot>
  );
}
```

* [DataSlot](../../frontend/src/lib/ui/DataSlot.jsx) keeps the shape during a first
  failure and offers Retry. An empty array is a confirmed empty result. A transient
  refresh failure leaves the last same-session result visible with a warning.
* Study clears that result on 401, 403 or 404. The refusal message replaces Retry.
  The session key remounts the reader when the account changes. A path alone
  cannot identify a person. Keep account-specific results out of a path-only cache.
* For a write, follow the owner's mutation handler and the [DaysideAPI client](../../frontend/src/lib/api.mjs)
  signature `DaysideAPI(path, data, method, requestOptions)`. Let the client supply
  request context. Show failures, restore accurate state and test refusal. Hiding
  a control never authorizes a request.

For a launch or widget, also declare `data` as `none`, `host`, `self` or `mixed`
and the [required placeholder](../reference/core/loading-shapes.md#what-must-be-declared)
in the owning manifest. A self-fetching component draws its own shape. Follow
[the widget walkthrough](../../.github/CONTRIBUTING.md#add-a-widget-and-a-shared-capability)
to generate and verify registration.

## Exercise the UI without a server

Save `SourceCount.test.jsx` beside the component. This test supplies the same
result shape as the hook, including the cleared data after a refusal.

```jsx
// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SourceCount } from './SourceCount.jsx';

it('offers retry for a failed read and stops offering it on refusal', () => {
  const reload = vi.fn();
  const view = catalog => <SourceCount catalog={{ ...catalog, reload }} />;
  const { rerender } = render(view({ error: new Error('offline') }));
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(reload).toHaveBeenCalledOnce();
  rerender(view({ data: { sources: [] } }));
  expect(screen.getByText('No sources yet.')).toBeTruthy();
  rerender(view({ error: { status: 403 }, data: null }));
  expect(screen.getByRole('alert').textContent).toContain('unavailable');
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
});
```

Run `npm run test:file -- __app_modules/learning/study/browser/SourceCount.test.jsx`
after creating both files. [Study's own tests](../../__app_modules/learning/study/browser/StudyApp.test.jsx)
also exercise the hook on account switches and refusals.

## Import a capability

[Showrunner's NowNextBar](../../__app_modules/household/showrunner/browser/NowNextBar.jsx)
uses [the presentation interface](../../__capabilities/presentation/browser/public.mjs).
From that directory, the import is

```jsx
import { PresentationControls } from '../../../../__capabilities/presentation/browser/public.mjs';
```

The app supplies the live item, preview and command handler. Presentation owns
the controls. Importing `PresentationControls.jsx` directly triggers `private-entry`.
Use the listed entry. For a missing export, agree on the public name with the
provider and test both sides. Keep application bindings in the app or composition.
A capability importing an app triggers `direction`. Visibility grants no permissions.

## Check the result

Run these at the repository root after [setup](../../.github/CONTRIBUTING.md#development-setup).
The tests exercise the existing examples. Add a test beside your own view as well.

```bash
npm run governance -- --full
npm run audit:owners
npm run audit:loading-shapes -- --check
npm run audit:ui
npm run audit:css-ownership
npm run check:scss
npm run test:file -- __app_modules/learning/study/browser/StudyApp.test.jsx frontend/src/lib/ui/DataSlot.test.jsx
npm run test:file -- __app_modules/household/showrunner/browser/ShowrunnerApp.test.jsx frontend/src/lib/ui/chrome/webAppRoutes.test.js frontend/src/dev/DsGallery/DsGallery.test.jsx
```

| Enforcement | Failure and repair |
| --- | --- |
| [Pre-commit](../../tools/scripts/git-hooks/pre-commit) and [Architecture CI](../../.github/workflows/architecture.yml) | Ownership and governance check import boundaries. CI runs the full scan, including nested app views. For `frontend-alias` inside `frontend/src`, replace a root-only `#frontend/` import with a relative path. Browser code built by [Vite](../../frontend/vite.config.js) can use `@/lib/ui`. |
| CI loading audit | `DataSlot requires a shape` calls for a real placeholder component. Give a persistent slot a unique literal component and region ID pair. Review the actual layout separately. |
| Local pre-commit | The [UI audit](../../tools/scripts/audit-ui-tokens.mjs) checks selected roots and per-rule counts. Study is outside those roots. Fix `native-control` with a shared control and `raw-color` with [theme tokens](../../frontend/src/lib/theme/tokens.mjs) such as `var(--ds-text-mid)`. Import the stylesheet your component needs and fix Sass errors at their source. |

**Review in a browser.** Confirm keyboard and touch access, visible focus,
accessible control names, reduced motion and narrow and wide layouts. Exercise
slow, empty, successful and failed reads, retry, access loss and an account switch.
Verify the old account's data disappears. For a shared UI or token change,
inspect [the gallery at phone and desktop widths](../reference/frontend/design-system.md#visual-verification).
The static checks and jsdom tests cannot establish visual correctness.
