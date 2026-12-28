import { getWidgetRegistry } from "../../../../../__capabilities/screen-host/browser/public.mjs";
import { installWidgets } from '../../generated/widgets.mjs';

export function registerBuiltinWidgets() {
  const registry = getWidgetRegistry();
  // School defaults to embedded mode. Keep its generated component and layout props intact.
  installWidgets(registry, 'builtin');
  return registry;
}
