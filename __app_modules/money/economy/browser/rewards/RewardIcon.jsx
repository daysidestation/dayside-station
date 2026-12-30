import CoinIcon from '@/lib/icons/CoinIcon.jsx';
import GemIcon from '@/lib/icons/GemIcon.jsx';
import MedallionIcon from '@/lib/icons/MedallionIcon.jsx';
import PearlIcon from '@/lib/icons/PearlIcon.jsx';

export default function RewardIcon({ type, metal = 'gold', size = '1em', color, ...props }) {
  if (type === 'silver' || type === 'gold') return <CoinIcon metal={type} size={size} {...props} />;
  if (type === 'gems') return <GemIcon size={size} color={color} {...props} />;
  if (type === 'pearls') return <PearlIcon size={size} {...props} />;
  if (type === 'medallions') return <MedallionIcon metal={metal} size={size} {...props} />;
  const [light, dark] = ['#fff09d', '#e29a1d'];
  return <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" {...props}>
    <path fill="none" stroke={dark} strokeWidth="4" d="M12 9H4q0 16 15 16M36 9h8q0 16-15 16"/>
    <path fill={dark} d="M21 24h6v10l7 4H14l7-4zM11 4h26v9q0 16-13 16T11 13z"/>
    <path fill={light} d="M12 4h20v9q0 12-10 14Q12 24 12 13z"/>
    <path fill={dark} d="m23 8 2 5 6 1-5 3 2 6-5-4-5 4 2-6-5-3 6-1z"/>
    <rect x="10" y="37" width="28" height="8" rx="2" fill="#a96744"/><path stroke={light} strokeWidth="3" d="M17 41h14"/>
  </svg>;
}
