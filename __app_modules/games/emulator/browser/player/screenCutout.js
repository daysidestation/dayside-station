// The console artwork's screen aperture, in percentages of the full bezel.
export function screenCutout(screen) {
  if (!Number.isFinite(screen?.x)) return undefined;
  return { inset: 'auto', left: `${screen.x}%`, top: `${screen.y}%`, width: `${screen.width}%`, height: `${screen.height}%` };
}
