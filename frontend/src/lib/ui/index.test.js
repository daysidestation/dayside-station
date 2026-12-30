import { describe, it, expect } from 'vitest';
import * as ui from './index.js';

// Every public component or hook with an entry in
// __docs/reference/frontend/design-system.md must be reachable from the barrel.
const PUBLIC_EXPORTS = [
  'useViewScroll', 'COMPACT_VIEWPORT_QUERY', 'useCompactViewport',
  'AppFrame', 'AppView', 'ViewOverlays', 'PlaybackFrame', 'useAppMainRef',
  'AppThemeProvider', 'AppChrome', 'ChromeTools', 'DaysideWordmark', 'PlaybackHeader', 'Sheet', 'ActionMenu', 'ActionRow', 'ConfirmModal', 'FormDialog',
  'useOverlayScrollLock', 'useSheetSubmission', 'useKeyedSubmission', 'usePressHoldOffer',
  'useFocusAfterRemoval', 'useFocusRegion', 'useRetryRegion',
  'DismissStackProvider', 'useDismissLayer',
  'LoadingState', 'MainAction', 'ErrorState', 'EmptyState', 'StateMessage', 'BootSurface',
  'Callout', 'ColorSchemeMenu', 'FieldRow', 'SectionCard', 'StatCard', 'Skeleton', 'SkeletonText', 'DataSlot', 'FallbackPlaceholder', 'dataOutcome', 'DateStepper', 'createAppLogger',
  'TouchButton', 'ToastRegion', 'Toast', 'Button', 'SubmitButton', 'Select', 'UiIcon', 'Kbd', 'ProportionBar', 'ContextMenu',
  'splitTopMore', 'TopMoreList', 'TopMoreMenu',
];

describe('lib/ui barrel', () => {
  it.each(PUBLIC_EXPORTS)('exports %s', (name) => {
    expect(ui[name]).toBeDefined();
  });

  it('has no undocumented exports', () => {
    expect(Object.keys(ui).sort()).toEqual([...PUBLIC_EXPORTS].sort());
  });
});
