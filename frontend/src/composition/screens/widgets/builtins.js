import { getWidgetRegistry } from "../../../../../__capabilities/screen-host/browser/public.mjs";
import { installWidgets } from '../../generated/widgets.mjs';

export function registerBuiltinWidgets() {
  const registry = getWidgetRegistry();
  installWidgets(registry, 'builtin');
  return registry;
}
