import React from 'react';

// A small set of print palettes. Keep a title's colours when the shelf rotates.
const inks = [
  ['cyan', 'teal', 'yellow'], ['pink', 'red', 'orange'],
  ['indigo', 'blue', 'yellow'], ['teal', 'lime', 'yellow'],
  ['orange', 'orange', 'yellow'], ['violet', 'grape', 'pink'],
];

function Landscape({ variant }) {
  return <>
    <circle cx={variant ? 70 : 32} cy="67" r="15" fill="var(--paper)" />
    <path d="M0 75 18 65 33 72 52 61 79 75 100 65V100H0Z" fill="var(--middle)" />
    <path d="M0 72Q26 83 48 78T100 73V100H0Z" fill="var(--paper)" />
    <path d="M0 76Q40 94 100 78V100H0Z" fill="var(--middle)" />
    <path d="M0 87 Q23 77 57 91 Q81 98 100 80 V100 H0Z" fill="var(--ink)" />
    <path d="M44 56q3-1 5 2 1-4 5-4m1-5q2 0 3 2 2-3 4-3" stroke="var(--mantine-color-yellow-0)" fill="none" />
  </>;
}

function Music({ score }) {
  return <>
    {!score && <circle cx="65" cy="87" r="36" fill="var(--middle)" />}
    {[0, 5, 10, 15, 20].map(y => <path key={y} d="M-5 62Q24 48 50 62T105 62"
      transform={`translate(0 ${y})`} stroke="var(--paper)" strokeWidth=".65" fill="none" />)}
    <path d="M34 75V54L64 61V82H61V68L37 62V75Z" fill="var(--mantine-color-yellow-0)" />
    <g fill="var(--mantine-color-yellow-0)" transform="skewY(-16)">
      <ellipse cx="30" cy="84" rx="7" ry="5" /><ellipse cx="57" cy="99" rx="7" ry="5" />
    </g>
  </>;
}

function Night() {
  return <>
    <path fill="var(--paper)" d="M47 49a21 21 0 1 0 23 27A24 24 0 0 1 47 49Z" />
    <path fill="var(--mantine-color-yellow-0)" d="m66 47 2 8 7 2-7 2-2 8-2-8-7-2 7-2zM20 55l1 5 5 1-5 1-1 5-1-5-5-1 5-1zm64 13 1 4 4 1-4 1-1 4-1-4-4-1 4-1z" />
    <path fill="var(--middle)" d="M0 73Q21 72 52 89T100 75V100H0Z" />
    <path fill="var(--paper)" d="M0 94Q37 95 65 85T100 91V100H0Z" />
  </>;
}

export function PrintedCover({ title, name }) {
  const key = Array.from(title.id).reduce((n, ch) => (n * 31 + ch.codePointAt(0)) >>> 0, 0);
  const [ink, middle, paper] = inks[key % inks.length];
  const score = title.type === 'notation';
  const music = score || ['audio', 'song', 'track', 'hymn'].includes(title.type);
  const night = title.type === 'nursery' || title.type === 'carols';
  return (
    <span className="printed-cover" aria-hidden="true" style={{
      '--ink': `color-mix(in srgb, var(--mantine-color-${ink}-9) 54%, var(--mantine-color-black))`,
      '--middle': `var(--mantine-color-${middle}-6)`,
      '--paper': `var(--mantine-color-${paper}-3)`,
    }}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
        {music ? <Music score={score} /> : night ? <Night /> : <Landscape variant={key % 2} />}
      </svg>
      <span className="cover__name" data-long={name.length > 24}>{name}</span>
    </span>
  );
}
