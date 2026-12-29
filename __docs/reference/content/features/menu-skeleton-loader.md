# Menu Skeleton Loader

Related code:
- `MenuSkeleton.jsx`, `Menu.scss` and `Menu.jsx` in `__app_modules/media/media-library/browser/menu/`
- `frontend/src/composition/screens/widgets/MenuWidget.jsx`

## Purpose
Menu loading states should avoid blank screens or player-specific spinners. The menu skeleton loader provides a consistent shimmer layout that mirrors the menu header and grid so users perceive a stable structure while data loads.

## Usage
- Use `MenuSkeleton` for menu data fetches (`!loaded`) in the menus of a screen.
- Do not use the skeleton for empty states. Render a distinct empty message once data is loaded.
- Keep player-context loading states (deep links, autoplay) on `PlayerOverlayLoading` or other player-specific indicators.

## Styling
- Skeleton shimmer and pulse utilities live in `frontend/src/styles/_skeleton.scss` and are imported by `Menu.scss`.
- Menu skeleton elements reuse `menu-item` sizing to avoid layout shifts.
- The menu container uses a short fade-in animation to soften the swap from skeleton to real content.
