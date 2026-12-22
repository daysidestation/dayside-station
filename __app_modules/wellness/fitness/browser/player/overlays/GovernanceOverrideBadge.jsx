import React from 'react';
import PropTypes from 'prop-types';
import "./GovernanceOverrideBadge.scss";

/**
 * Says, on the garage screen, that a fingerprint lifted the workout's lock for the
 * video now playing (Play anyway from a phone, or the in-player Unlock). A plain
 * status chip: opaque, fixed in a corner of the player (no layout shift), takes no
 * taps. The player clears the override when the item changes, which removes it.
 */
export default function GovernanceOverrideBadge({ active }) {
  if (!active) return null;
  return (
    <div className="governance-override-badge" role="status" data-testid="governance-override-badge">
      <span className="governance-override-badge__dot" aria-hidden="true" />
      <span className="governance-override-badge__text">Workout lock lifted · this video only</span>
    </div>
  );
}

GovernanceOverrideBadge.propTypes = { active: PropTypes.bool };
