import React from 'react';
import { useFitnessContext } from "../../context/FitnessContext.jsx";
import { DaysideMediaPath } from '@/lib/api.mjs';
import { buildGuestOptions, nextGenericGuestName, zonesMapToArray } from "../../lib/guestOptionsBuilder.js";
import { genericGuestImageId } from "../../lib/guestPlaceholders.js";
import getLogger from '@/lib/logging/Logger.js';

/**
 * Who is wearing this heart-rate strap: the picker the sidebar menu shows in
 * guest mode. Lists the strap's owner and Guest, then friends and family, and
 * can tell the session to ignore the strap. Choosing closes the menu.
 */
const GuestPicker = ({ targetDeviceId, targetDefaultName, assignGuestToDevice, guestCandidates = [], onClose }) => {
  const fitnessContext = useFitnessContext();
  const deviceAssignments = React.useMemo(
    () => fitnessContext?.deviceAssignments || [],
    [fitnessContext?.deviceAssignments],
  );
  const getDeviceAssignment = fitnessContext?.getDeviceAssignment;
  const activeHeartRateParticipants = React.useMemo(
    () => fitnessContext?.activeHeartRateParticipants || [],
    [fitnessContext?.activeHeartRateParticipants],
  );
  const [selectedTab, setSelectedTab] = React.useState('friends');
  const suppressDeviceUntilNextReading = fitnessContext?.suppressDeviceUntilNextReading;
  const deviceIdStr = targetDeviceId ? String(targetDeviceId) : null;
  const activeAssignment = deviceIdStr
    ? (typeof getDeviceAssignment === 'function'
        ? getDeviceAssignment(deviceIdStr)
        : deviceAssignments.find((entry) => String(entry.deviceId) === deviceIdStr))
    : null;
  const baseUser = deviceIdStr ? fitnessContext?.getUserByDevice?.(deviceIdStr) : null;
  const baseName = activeAssignment?.metadata?.baseUserName || targetDefaultName || baseUser?.name || null;
  const monitorLabel = deviceIdStr ? `#${deviceIdStr}` : 'Unknown';
  const currentLabel = activeAssignment?.occupantName || activeAssignment?.metadata?.name || baseName || 'Unassigned';
  // Continuous-usage threshold (fitness.yml → governance.usage_threshold_seconds,
  // 300s default — same resolution FitnessContext uses for GuestAssignmentService).
  const fitnessRoot = fitnessContext?.fitnessConfiguration?.fitness
    || fitnessContext?.fitnessConfiguration
    || {};
  const usageThresholdSeconds = fitnessRoot?.governance?.usage_threshold_seconds;
  // Audit N4: configured guest profiles (fitness.yml → guest_profiles) drive
  // age-class generic options (e.g. kid zone-threshold overrides).
  const guestProfiles = fitnessRoot?.guest_profiles || null;
  const usageThresholdMs = (Number.isFinite(usageThresholdSeconds) ? usageThresholdSeconds : 300) * 1000;
  const segmentAgeMs = Number.isFinite(activeAssignment?.updatedAt)
    ? Date.now() - activeAssignment.updatedAt
    : null;
  const segmentWillTransfer = Number.isFinite(segmentAgeMs) && segmentAgeMs < usageThresholdMs;

  const guestOptions = React.useMemo(() => buildGuestOptions({
    guestCandidates,
    deviceAssignments,
    activeAssignment,
    activeHeartRateParticipants,
    baseName,
    baseUserId: baseName ? (fitnessContext?.getUserByName?.(baseName)?.id ?? null) : null,
    selectedTab,
    guestProfiles
  }), [guestCandidates, activeAssignment, baseName, selectedTab, deviceAssignments, activeHeartRateParticipants, fitnessContext, guestProfiles]);

  const pickerLogger = React.useMemo(() => getLogger().child({ component: 'fitness-guest-picker' }), []);
  // guest_picker.opened — once per (device) open, with what was offered on
  // each tab, so "why couldn't I pick X?" is answerable from the log store.
  const pickerOpenLoggedRef = React.useRef(null);
  React.useEffect(() => {
    if (!deviceIdStr) return;
    if (pickerOpenLoggedRef.current === deviceIdStr) return;
    pickerOpenLoggedRef.current = deviceIdStr;
    const offered = (tab) => buildGuestOptions({
      guestCandidates, deviceAssignments, activeAssignment, activeHeartRateParticipants,
      baseName, baseUserId: guestOptions.topOptions.find((o) => o.isOriginal)?.id ?? null,
      selectedTab: tab, guestProfiles
    }).filteredOptions.map((o) => o.id);
    pickerLogger.info('guest_picker.opened', {
      deviceId: deviceIdStr,
      occupantId: activeAssignment?.occupantId || activeAssignment?.metadata?.profileId || null,
      occupantName: currentLabel,
      baseName,
      unmapped: !baseName,
      topOptions: guestOptions.topOptions.map((o) => o.id),
      friends: offered('friends'),
      family: offered('family'),
      excludedLive: activeHeartRateParticipants.filter((p) => p?.isActive).map((p) => p.id || p.profileId || null),
      candidateCount: guestCandidates.length
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceIdStr]);

  // Auto-switch to Family tab if Friends tab is empty or all used up
  React.useEffect(() => {
    if (selectedTab === 'friends' && guestOptions.filteredOptions.length === 0) {
      setSelectedTab('family');
    }
  }, [selectedTab, guestOptions.filteredOptions.length]);

  const handleAssignGuest = (option) => {
    if (!assignGuestToDevice || !deviceIdStr) return;
    // W2: generic "Guest" gets a device-keyed alias so two simultaneous
    // Guests on different devices resolve to distinct User identities.
    // Configured users keep their explicit profileId / id.
    const profileId = option.isGeneric
      ? `guest_${deviceIdStr}`
      : (option.profileId || option.id);
    // Audit N3: simultaneous generic Guests get numbered names (Guest, Guest 2, ...)
    const name = option.isGeneric
      ? nextGenericGuestName(deviceAssignments)
      : option.name;
    // Audit N4: age-class options (e.g. Guest kid) carry configured zone
    // overrides into ledger metadata.zones, which
    // UserManager.resolveUserForDevice applies via buildZoneConfig.
    const ageClass = option.ageClass || null;
    const zones = ageClass ? zonesMapToArray(guestProfiles?.[ageClass]?.zones) : null;
    // A household member on a borrowed strap is HIMSELF, not a guest: a
    // governance subject, saved with his own flags, earning his own badge.
    const occupantType = option.isPrimary ? 'member' : 'guest';
    pickerLogger.info('guest_picker.selected', {
      deviceId: deviceIdStr,
      from: activeAssignment?.occupantId || activeAssignment?.metadata?.profileId || null,
      to: profileId,
      candidateId: option.id,
      source: option.source || null,
      tab: selectedTab,
      isGeneric: Boolean(option.isGeneric),
      isPrimary: Boolean(option.isPrimary),
      isOriginal: Boolean(option.isOriginal),
      occupantType,
      ageClass: option.ageClass || null,
      baseName
    });
    assignGuestToDevice(deviceIdStr, {
      name,
      profileId,
      candidateId: option.id,
      source: option.source,
      baseUserName: baseName,
      occupantType,
      // The candidate's returnee/shareable bypass must reach the service guard.
      ...(option.allowWhileAssigned ? { allowWhileAssigned: true } : {}),
      ...(ageClass ? { ageClass } : {}),
      ...(zones ? { zones } : {})
    });
    if (onClose) onClose();
  };

  const handleRemoveUser = React.useCallback(() => {
    if (!deviceIdStr || !suppressDeviceUntilNextReading) return;
    suppressDeviceUntilNextReading(deviceIdStr);
    if (onClose) onClose();
  }, [deviceIdStr, suppressDeviceUntilNextReading, onClose]);

  const canRemoveUser = Boolean(deviceIdStr && suppressDeviceUntilNextReading);

  if (!deviceIdStr) {
    return (
      <div className="menu-section">
        <div className="menu-item">Select a monitor to assign a guest.</div>
      </div>
    );
  }

  const renderOption = (option) => {
    const avatarClass = ['guest-option-avatar'];
    if (option.isGeneric) avatarClass.push('placeholder');
    return (
      <button
        key={`guest-option-${option.id}`}
        type="button"
        className={`menu-item guest-option ${option.isGeneric ? 'generic' : ''}`}
        onClick={() => handleAssignGuest(option)}
      >
        <div className={avatarClass.join(' ')}>
          <img
            src={DaysideMediaPath(`/static/img/users/${
              option.isGeneric ? genericGuestImageId(option.ageClass) : (option.profileId || option.id)
            }`)}
            alt={`${option.name} avatar`}
            data-generic={option.isGeneric ? '1' : undefined}
            onLoad={(e) => {
              const parent = e.target.closest('.guest-option-avatar');
              if (parent) parent.classList.remove('placeholder');
            }}
            onError={(e) => {
              if (e.target.dataset.fallback) {
                const parent = e.target.closest('.guest-option-avatar');
                if (parent) parent.classList.add('placeholder');
                e.target.style.display = 'none';
                return;
              }
              e.target.dataset.fallback = '1';
              const parent = e.target.closest('.guest-option-avatar');
              if (parent) parent.classList.add('placeholder');
              e.target.src = DaysideMediaPath('/static/img/users/user');
            }}
          />
        </div>
        <div className="guest-option-details">
          <span className="guest-option-name">{option.name}</span>
          {option.source && <span className="guest-option-source">{option.source}</span>}
        </div>
      </button>
    );
  };

  return (
    <div className="guest-mode-content">
      {!baseName && (
        <div className="guest-menu-hint">
          Unrecognized heart-rate strap <strong>{monitorLabel}</strong>.
          Pick who’s wearing it — or “Guest” if they’re visiting.
        </div>
      )}
      {segmentWillTransfer && (
        <div className="guest-menu-note">
          {currentLabel}’s last {Math.max(1, Math.round(segmentAgeMs / 60000))} min on this
          strap will transfer to whoever you pick.
        </div>
      )}
      {/* Top options: Original and Guest */}
      {guestOptions.topOptions.length > 0 && (
        <div className="menu-section">
          {guestOptions.topOptions.map(renderOption)}
        </div>
      )}

      {/* Tabs for filtering */}
      <div className="guest-tabs">
        <button
          type="button"
          className={`guest-tab ${selectedTab === 'friends' ? 'active' : ''}`}
          onClick={() => setSelectedTab('friends')}
        >
          Friends
        </button>
        <button
          type="button"
          className={`guest-tab ${selectedTab === 'family' ? 'active' : ''}`}
          onClick={() => setSelectedTab('family')}
        >
          Family
        </button>
      </div>

      {/* Filtered options based on selected tab */}
      {guestOptions.filteredOptions.length > 0 && (
        <div className="menu-section guest-grid">
          {guestOptions.filteredOptions.map(renderOption)}
        </div>
      )}

      <div className="menu-section">
        <button
          type="button"
          className="menu-item action-item danger"
          onClick={handleRemoveUser}
          disabled={!canRemoveUser}
        >
          ⛔ Ignore This Strap
        </button>
      </div>
    </div>
  );
};

export default GuestPicker;
