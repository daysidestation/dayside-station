import { formatMinutes } from '../../../../__capabilities/duration-label/browser/public.mjs';

export default function ReadingGoal() {
  return `Read for ${formatMinutes(15)}`;
}
