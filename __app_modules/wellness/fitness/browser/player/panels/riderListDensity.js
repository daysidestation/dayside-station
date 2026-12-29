// Continuous card sizing, bounded for readable text and a quiet single rider.
export const RIDER_MIN_PX = 64;
export const RIDER_SINGLE_CAP_PX = 132;
// Row gap between roster children. At the 64px floor the tight gap wins back
// overhead (five riders + three headers = 7 gaps x 6px) before scaling the roster.
export const RIDER_GAP_PX = 10;
export const RIDER_GAP_TIGHT_PX = 4;

// singleCap: 132 keeps a lone rider's card quiet; with an HR trend to draw the
// card may grow to TREND_SINGLE_CAP_PX (hrTrend.js) so the chart fills it.
export function allocateRiderHeight({ room, overhead, count, singleCap = RIDER_SINGLE_CAP_PX }) {
  if (!count) return RIDER_MIN_PX;
  const height = Math.floor((room - overhead) / count);
  return Math.max(RIDER_MIN_PX, count === 1 ? Math.min(singleCap, height) : height);
}

// Picks the gap and the card height together. `content` is the non-card
// height with NO gaps in it, so the answer does not depend on the gap the
// grid currently wears: switching gap can never feed back into the choice.
export function allocateRiderLayout({ room, content, gaps, count, singleCap }) {
  const at = (gap) => allocateRiderHeight({ room, overhead: content + gaps * gap, count, singleCap });
  const roomy = Math.floor((room - content - gaps * RIDER_GAP_PX) / Math.max(1, count));
  if (!count || roomy >= RIDER_MIN_PX) return { height: at(RIDER_GAP_PX), gap: RIDER_GAP_PX };
  return { height: at(RIDER_GAP_TIGHT_PX), gap: RIDER_GAP_TIGHT_PX };
}

// Reserve space for a readable card and zone label per person. In a crowd
// the equipment gets at most a fifth of the column, including its gaps.
export function equipmentZoom(room, naturalHeight, count) {
  if (!naturalHeight || !room) return 1;
  const budget = count ? Math.max(room * 0.2, Math.min(room * 0.4, room - count * 96)) : room;
  return Math.min(1, budget / naturalHeight);
}

// Use unzoomed equipment heights for a single budget. The wrapper measured
// below already includes the scaled footer, so it needs no extra deduction.
export function fitEquipment(column, content, pinned, count) {
  const blocks = [...content.querySelectorAll('.rider-equipment')];
  if (pinned) blocks.push(pinned);
  if (!blocks.length) return;
  const room = column.clientHeight - (parseFloat(getComputedStyle(column).paddingBottom) || 0);
  const natural = blocks.reduce((sum, block) => sum + block.offsetHeight, 0);
  const scale = equipmentZoom(room, natural, count);
  for (const block of blocks) {
    if (Number(block.style.zoom) !== scale) block.style.zoom = String(scale);
  }
}

export function measureRiderLayout(container, content, { singleCap } = {}) {
  const grid = content?.querySelector('.device-grid');
  if (!container || !grid) return { height: RIDER_MIN_PX, gap: RIDER_GAP_PX };
  const style = getComputedStyle(container);
  const room = Math.floor(container.getBoundingClientRect().height || container.clientHeight) - (parseFloat(style.paddingTop) || 0) - (parseFloat(style.paddingBottom) || 0);
  const children = [...grid.children].filter(child => getComputedStyle(child).position !== 'absolute');
  // CSS zoom participates in flex layout. Measure in the grid's own units
  // so a previous shrink cannot make the next measurement undo it.
  const zoom = Number(content.style.zoom) || 1;
  let count = 0;
  let nonCard = 0;
  for (const child of children) {
    const card = child.querySelector('.fitness-device.card-horizontal.heart-rate');
    // Measure each occupied child rather than grid.scrollHeight. FlipMove may
    // retain a previous grid height or animate transforms during a roster edit.
    nonCard += child.getBoundingClientRect().height / zoom;
    if (card) {
      count++;
      nonCard -= card.getBoundingClientRect().height / zoom;
    }
  }
  const gaps = Math.max(0, children.length - 1);
  const layout = allocateRiderLayout({ room, content: nonCard, gaps, count, singleCap });
  const needed = nonCard + gaps * layout.gap + count * layout.height;
  // Keep avatars, text and zone badges proportional below the normal floor.
  if (room > 1 && needed > room) layout.zoom = (room - 1) / needed;
  return layout;
}

export function measureRiderHeight(container, content) {
  return measureRiderLayout(container, content).height;
}
