import { getWidgetRegistry } from "../../../../../__capabilities/screen-host/browser/public.mjs";
import Upcoming from "../../../../../__app_modules/household/home/browser/upcoming.mjs";
import { FinanceChart } from "../../../../../__app_modules/money/finance/browser/widget.mjs";
import Weight from "../../../../../__app_modules/wellness/health/browser/weight-widget.mjs";
import EntropyPanel from "../../../../../__app_modules/household/home/browser/entropy/EntropyPanel.jsx";
import { installWidgets } from '../../generated/widgets.mjs';
import CameraOverlay from "../../../../../__app_modules/household/camera/browser/overlay.mjs";
import PartyGamesApp from "../../../../../__app_modules/games/party-games/browser/widget.mjs";

export function registerBuiltinWidgets() {
  const registry = getWidgetRegistry();
  installWidgets(registry, 'builtin', [
    ['calendar', Upcoming, null, 4],
    ['finance', FinanceChart, null, 5],
    ['health', Weight, null, 6],
    ['entropy', EntropyPanel, null, 7],
    ['camera', CameraOverlay, null, 12],
    ['party-games', PartyGamesApp, null, 13],
  ]);
  return registry;
}
