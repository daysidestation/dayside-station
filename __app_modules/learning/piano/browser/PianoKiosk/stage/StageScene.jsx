/**
 * The stage's drawings: a snowy village at dusk, and the wreath that frames a
 * performer. Plain SVG shapes, drawn once. At most one group moves, by opacity,
 * so an old tablet has nothing to repaint.
 */

const SPRUCES = [
  // x, foot y, height, shade; the last two "near" ones stand only where no words or portrait do
  [58, 640, 250, 'far'], [168, 622, 170, 'far'], [1010, 600, 170, 'far'], [1112, 612, 230, 'far'], [1218, 634, 280, 'far'],
  [-4, 742, 330, 'near'], [1294, 740, 300, 'near'], [262, 700, 190, 'near', true], [1180, 764, 330, 'near', true],
];

const STARS = [
  [92, 84, 2.6], [274, 58, 2.2], [352, 148, 1.6], [438, 70, 2.8], [540, 34, 1.8], [622, 112, 2],
  [724, 52, 2.4], [806, 136, 1.7], [884, 44, 2], [962, 172, 2.4], [1120, 62, 1.8], [1206, 150, 2.6], [1240, 38, 1.8],
  [60, 262, 1.7], [700, 208, 1.6], [1090, 246, 1.8], [160, 330, 1.5], [860, 268, 1.6],
];

function Spruce({ x, foot, height, shade }) {
  const w = height * 0.46;
  // Three skirts of branches, each with snow resting on its left shoulder.
  const tiers = [[0, 0.46, 0.58], [0.24, 0.72, 0.8], [0.5, 1, 1]];
  return (
    <g className={`piano-stage__spruce piano-stage__spruce--${shade}`} transform={`translate(${x} ${foot - height})`}>
      <rect x={-w * 0.06} y={height * 0.96} width={w * 0.12} height={height * 0.09} className="piano-stage__trunk" />
      {tiers.slice().reverse().map(([top, bottom, span]) => {
        const half = (w / 2) * span;
        const y0 = top * height;
        const y1 = bottom * height;
        return (
          <g key={top}>
            <path d={`M0 ${y0} L${half} ${y1} Q0 ${y1 + height * 0.05} ${-half} ${y1} Z`} />
            <path className="piano-stage__snowcap" d={`M0 ${y0} L${-half} ${y1} Q${-half * 0.62} ${y1 - height * 0.03} ${-half * 0.5} ${y1 - height * 0.11} Q${-half * 0.24} ${y1 - height * 0.1} ${-half * 0.2} ${y0 + (y1 - y0) * 0.5} Q0 ${y0 + (y1 - y0) * 0.42} 0 ${y0} Z`} />
          </g>
        );
      })}
    </g>
  );
}

function Cottage({ x, y, scale = 1 }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <rect x="98" y="-104" width="20" height="46" fill="#5b2f33" />
      <path d="M94 -106 h28 v-7 q-14 -8 -28 0 Z" fill="#f4f7fb" />
      <rect x="0" y="-52" width="140" height="66" fill="#7a3b3a" />
      <path d="M-14 -48 L70 -112 L154 -48 Z" fill="#eef4fb" />
      <path d="M0 -48 L70 -100 L140 -48 Z" fill="#6a3233" />
      <rect x="58" y="-32" width="26" height="46" rx="13" fill="#3c2226" />
      <g fill="#ffd98a">
        <rect x="16" y="-34" width="26" height="26" rx="2" />
        <rect x="100" y="-34" width="26" height="26" rx="2" />
        <circle cx="70" cy="-68" r="8" />
      </g>
      <g stroke="#7a3b3a" strokeWidth="3">
        <path d="M29 -34 v26 M16 -21 h26 M113 -34 v26 M100 -21 h26" />
      </g>
    </g>
  );
}

const trees = (shade, village) => SPRUCES.filter(([, , , s, open]) => s === shade && (village || !open))
  .map(([x, foot, height]) => <Spruce key={x} {...{ x, foot, height, shade }} />);

/**
 * The whole-screen backdrop. `village` adds the cottages, the middle trees and the one
 * large star (the resting card); a performer's card leaves that ground clear.
 * `deepSnow` raises the front snow to carry a line of words.
 */
export function VillageScene({ village = false, deepSnow = false }) {
  return (
    <svg className="piano-stage__scene" viewBox="0 0 1280 800" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="stage-dusk" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#12234a" />
          <stop offset="0.36" stopColor="#2f4d82" />
          <stop offset="0.55" stopColor="#8d7fae" />
          <stop offset="0.7" stopColor="#f3b993" />
        </linearGradient>
      </defs>
      <rect width="1280" height="800" fill="url(#stage-dusk)" />
      <g fill="#fdf3d6">{STARS.map(([x, y, r]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} />)}</g>
      {village && (
        <g transform="translate(1040 128)">
          <path className="piano-stage__halo" d="M0 -78 L7 -7 L46 0 L7 7 L0 118 L-7 7 L-46 0 L-7 -7 Z" fill="#fff6d8" />
          <path d="M0 -34 L6 -6 L34 0 L6 6 L0 34 L-6 6 L-34 0 L-6 -6 Z" fill="#fffdf3" />
        </g>
      )}
      <path d="M0 566 Q190 486 420 548 T820 536 T1280 520 V800 H0 Z" fill="#a9b6d6" />
      {trees('far', village)}
      <path d="M0 634 Q260 556 560 624 T1280 590 V800 H0 Z" fill="#d3ddf0" />
      {village && (
        <>
          <Cottage x={470} y={622} scale={0.9} />
          <Cottage x={672} y={636} scale={1.12} />
          {/* Window light on the snow */}
          <path d="M484 635 h25 l10 20 h-45 Z M560 635 h25 l10 20 h-45 Z M690 652 h29 l12 26 h-53 Z M784 652 h29 l12 26 h-53 Z" fill="#ffe9b8" opacity="0.6" />
        </>
      )}
      <path d={deepSnow ? 'M0 566 Q320 512 660 548 T1280 540 V800 H0 Z' : 'M0 720 Q320 640 700 708 T1280 690 V800 H0 Z'} fill="#f3f7fd" />
      {trees('near', village)}
    </svg>
  );
}

// Leaves in three rings, turned a little out of step so the wreath reads as branches and not as a gear.
const LEAVES = [[150, 34, 38, '#1d5a41'], [168, 40, -34, '#2f7a55'], [159, 38, 8, '#256a4a']].flatMap(([radius, count, lean, fill], ring) => (
  Array.from({ length: count }, (_, i) => {
    const angle = (360 / count) * i + ring * 4;
    const size = 27 + ((i * 7 + ring * 5) % 4) * 3;
    return { key: `${ring}-${i}`, angle, radius, lean, size, fill };
  })
));
const BERRIES = [28, 74, 118, 238, 284, 332];

/** A holly wreath around whatever it frames; the hole takes a 268-unit circle of its 400. */
export function Wreath() {
  return (
    <svg className="piano-stage__wreath" viewBox="0 0 400 400" aria-hidden="true">
      <g transform="translate(200 200)">
        <circle r="159" fill="none" stroke="#174a36" strokeWidth="36" />
        {LEAVES.map(({ key, angle, radius, lean, size, fill }) => (
          <path key={key} fill={fill} transform={`rotate(${angle}) translate(0 ${-radius}) rotate(${90 + lean})`}
            d={`M0 ${-size} Q${size * 0.46} ${-size * 0.2} 0 ${size * 0.7} Q${-size * 0.46} ${-size * 0.2} 0 ${-size} Z`} />
        ))}
        {BERRIES.map((angle) => (
          <g key={angle} transform={`rotate(${angle}) translate(0 -159)`}>
            <circle cx="-9" cy="4" r="9" fill="#b3202e" /><circle cx="9" cy="5" r="9" fill="#cf2f3d" /><circle cy="-9" r="9" fill="#d9434f" />
            <circle cx="-3" cy="-12" r="2.4" fill="#ffd9d6" /><circle cx="6" cy="2" r="2.4" fill="#ffd9d6" />
          </g>
        ))}
        <g transform="translate(0 158)">
          <path d="M-8 6 L-46 62 L-22 58 L-14 76 L6 14 Z M8 6 L46 62 L22 58 L14 76 L-6 14 Z" fill="#9d1a28" />
          <path d="M0 0 Q-34 -44 -72 -26 Q-84 4 -66 28 Q-30 34 0 0 Z M0 0 Q34 -44 72 -26 Q84 4 66 28 Q30 34 0 0 Z" fill="#cf2f3d" />
          <path d="M-8 0 Q-34 -18 -56 -8 Q-60 6 -50 14 Q-26 14 -8 0 Z M8 0 Q34 -18 56 -8 Q60 6 50 14 Q26 14 8 0 Z" fill="#8e1723" />
          <rect x="-15" y="-15" width="30" height="30" rx="9" fill="#dc4450" />
        </g>
      </g>
    </svg>
  );
}

const BURST_COLORS = ['#ffd36b', '#fffdf3', '#e2525c', '#7fd0a6'];
/** Paper stars and streamers thrown up around the performer, once. */
export function Burst() {
  return (
    <svg className="piano-stage__burst" viewBox="-500 -400 1000 800" aria-hidden="true">
      {Array.from({ length: 60 }, (_, i) => {
        const angle = (i * 137.5) % 360;
        const reach = 238 + ((i * 53) % 190);
        // None falls on the line of words under the portrait.
        if (-Math.cos((angle * Math.PI) / 180) * reach > 170) return null;
        const fill = BURST_COLORS[i % 4];
        const place = `rotate(${angle}) translate(0 ${-reach}) rotate(${(i * 71) % 360})`;
        return i % 3 === 0
          ? <path key={i} transform={place} fill={fill} d="M0 -17 L4.6 -5.6 L17 -5 L7.4 3 L10.6 15 L0 8.4 L-10.6 15 L-7.4 3 L-17 -5 L-4.6 -5.6 Z" />
          : <rect key={i} transform={place} fill={fill} x="-4" y="-12" width="8" height="24" rx="2" />;
      })}
    </svg>
  );
}
