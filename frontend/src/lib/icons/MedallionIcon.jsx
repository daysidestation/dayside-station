const METALS = {
  bronze: ['#ffbf86', '#b46837'], silver: ['#f3f7ff', '#91a7bf'], gold: ['#fff09d', '#e29a1d'],
};

/** The sheet-music medal, in bronze, silver or gold. */
export default function MedallionIcon({ metal = 'gold', size = '1em', ...props }) {
  const [light, dark] = METALS[metal] ?? METALS.gold;
  return <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" {...props}>
    <path fill="#4772ce" d="M4 2h13l13 20-10 6z"/><path fill="#7cb5ff" d="M44 2H31L18 22l10 6z"/>
    <circle cx="24" cy="29" r="17" fill={dark}/><circle cx="24" cy="28" r="14" fill={light}/>
    <path fill={dark} d="M33 18v14c0 5-9 7-9 2 0-3 3-5 6-5v-6l-10 2v9c0 5-9 7-9 2 0-3 3-5 6-5V21z"/>
  </svg>;
}
