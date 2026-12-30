// Arrow keys go to the nearest control in that direction, as the eye expects.
const DIRECTION = { ArrowUp: [1, -1], ArrowDown: [1, 1], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

export function nextControl(from, controls, key) {
  const [axis, sign] = DIRECTION[key] ?? [];
  if (axis === undefined) return null;
  const box = el => { const r = el.getBoundingClientRect(); return [[r.left, r.right], [r.top, r.bottom]]; };
  const a = box(from);
  let best = null;
  let least = Infinity;
  for (const el of controls) {
    if (el === from) continue;
    const b = box(el);
    const ahead = sign > 0 ? b[axis][0] - a[axis][1] : a[axis][0] - b[axis][1];
    if (ahead < -4) continue;
    // How far to the side it is; nothing while the two overlap.
    const side = Math.max(0, b[1 - axis][0] - a[1 - axis][1], a[1 - axis][0] - b[1 - axis][1]);
    const score = Math.max(0, ahead) + side * 3;
    if (score < least) { least = score; best = el; }
  }
  return best;
}
