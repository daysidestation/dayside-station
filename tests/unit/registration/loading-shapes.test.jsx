// @vitest-environment dayside-dom
import { expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { discover } from '../../../tools/scripts/registration/read.mjs';
import { needsPlaceholder } from '../../../tools/scripts/registration/resolve.mjs';
import { launches } from '../../../frontend/src/composition/generated/launches.mjs';
import { registerBuiltinWidgets } from '../../../frontend/src/composition/screens/widgets/builtins.js';
import * as fitness from '../../../__app_modules/wellness/fitness/browser/index.js';

const registry = registerBuiltinWidgets();
const cases = [];
for (const { manifest } of discover(process.cwd())) {
  for (const app of manifest.experiences) {
    for (const role of ['launch', 'widget']) {
      const entry = app[role];
      if (!entry || !needsPlaceholder(entry)) continue;
      const Shape = role === 'widget' ? registry.getMeta(entry.key)?.placeholder
        : entry.appContainer ? launches[entry.key]?.placeholder : fitness[entry.placeholder.exported];
      cases.push([app.id, role, Shape]);
    }
  }
}

it.each(cases)('%s %s renders a decorative, deterministic shape with no focus targets', (_, role, Shape) => {
  expect(Shape).toBeTruthy();
  const mount = () => <MantineProvider withCssVariables={false}><section data-testid="wait"><Shape /></section></MantineProvider>;
  const view = render(mount());
  const region = view.getByTestId('wait');
  expect(region.children.length).toBeGreaterThan(0);
  for (const node of region.children) expect(node.getAttribute('aria-hidden')).toBe('true');
  expect(region.querySelector('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]')).toBeNull();
  const before = region.innerHTML;
  view.rerender(mount());
  expect(region.innerHTML).toBe(before);
});
