/**
 * TicketIcon — an independently drawn vertical admission pass with a
 * perforated edge and abstract issue marks.
 *
 * The geometry is original to this component and was designed without
 * reusing the prior SVG Repo path. Source code is covered by the repository's
 * MIT license; the previous source asset remains rights-unverified.
 */
import { useId } from 'react';
import { relight } from './iconColor.js';

export default function TicketIcon({
  size = '1em',
  color = '#d80027',
  star = '#ffda44',
  notch = '#ffffff',
  label = null,
  className = '',
}) {
  const titleId = `ticket-${useId().replace(/[^a-zA-Z0-9]/g, '')}-title`;
  const shade = relight(color, 0.37);
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={`ticket-icon${className ? ` ${className}` : ''}`}
      {...(label
        ? { role: 'img', 'aria-labelledby': titleId }
        : { 'aria-hidden': 'true', focusable: 'false' })}
    >
      {label && <title id={titleId}>{label}</title>}
      <path
        fill={color}
        d="M18 4h28a5 5 0 0 1 5 5v11a6 6 0 0 0 0 12v19a5 5 0 0 1-5 5H18a5 5 0 0 1-5-5V32a6 6 0 0 0 0-12V9a5 5 0 0 1 5-5Z"
      />
      <path fill={notch} d="M32 9a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2Zm0 8a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2Zm0 8a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2Zm0 8a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2Zm0 8a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2Zm0 8a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2Z" />
      <circle cx="22" cy="19" r="3" fill={star} />
      <path fill={shade} d="M19 29h8v3h-8zm0 7h8v3h-8zm0 7h8v3h-8zm15-13h10v3H34zm0 7h10v3H34zm0 7h7v3h-7z" />
    </svg>
  );
}
