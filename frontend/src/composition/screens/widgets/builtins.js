import { getWidgetRegistry } from "../../../../../__capabilities/screen-host/browser/public.mjs";
import { installWidgets } from '../../generated/widgets.mjs';
import CameraOverlay from "../../../../../__app_modules/household/camera/browser/overlay.mjs";
import PartyGamesApp from "../../../../../__app_modules/games/party-games/browser/widget.mjs";

export function registerBuiltinWidgets() {
  const registry = getWidgetRegistry();
  installWidgets(registry, 'builtin', [
    ['camera', CameraOverlay, null, 12],
    ['party-games', PartyGamesApp, null, 13],
  ]);
  return registry;
}
