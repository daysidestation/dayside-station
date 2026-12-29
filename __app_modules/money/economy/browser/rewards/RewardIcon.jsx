import CoinIcon from '@/lib/icons/CoinIcon.jsx';
import GemIcon from '@/lib/icons/GemIcon.jsx';
import PearlIcon from '@/lib/icons/PearlIcon.jsx';

const METALS = {
  bronze: ['#ffbf86', '#b46837'], silver: ['#f3f7ff', '#91a7bf'], gold: ['#fff09d', '#e29a1d'],
};

export default function RewardIcon({ type, metal = 'gold', size = '1em', color, ...props }) {
  if (type === 'silver' || type === 'gold') return <CoinIcon metal={type} size={size} {...props} />;
  if (type === 'gems') return <GemIcon size={size} color={color} {...props} />;
  if (type === 'pearls') return <PearlIcon size={size} {...props} />;
  const [light, dark] = METALS[metal];
  return <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" {...props}>
    {type === 'medallions' ? <>
      <path fill="#4772ce" d="M4 2h13l13 20-10 6z"/><path fill="#7cb5ff" d="M44 2H31L18 22l10 6z"/>
      <circle cx="24" cy="29" r="17" fill={dark}/><circle cx="24" cy="28" r="14" fill={light}/>
      <path fill={dark} d="M33 18v14c0 5-9 7-9 2 0-3 3-5 6-5v-6l-10 2v9c0 5-9 7-9 2 0-3 3-5 6-5V21z"/>
    </> : <>
      <path fill="none" stroke={dark} strokeWidth="4" d="M12 9H4q0 16 15 16M36 9h8q0 16-15 16"/>
      <path fill={dark} d="M21 24h6v10l7 4H14l7-4zM11 4h26v9q0 16-13 16T11 13z"/>
      <path fill={light} d="M12 4h20v9q0 12-10 14Q12 24 12 13z"/>
      <path fill={dark} d="m23 8 2 5 6 1-5 3 2 6-5-4-5 4 2-6-5-3 6-1z"/>
      <rect x="10" y="37" width="28" height="8" rx="2" fill="#a96744"/><path stroke={light} strokeWidth="3" d="M17 41h14"/>
    </>}
  </svg>;
}
