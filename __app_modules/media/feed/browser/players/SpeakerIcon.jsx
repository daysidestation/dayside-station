import { UiIcon } from '@/lib/ui/UiIcon.jsx';

/** Decorative speaker for the mute control: off, low or full. The control carries the name. */
export default function SpeakerIcon({ volume, muted, size = 18 }) {
  return <UiIcon name={muted || volume === 0 ? 'volumeOff' : volume < 0.5 ? 'volumeLow' : 'volume'} size={size} />;
}
