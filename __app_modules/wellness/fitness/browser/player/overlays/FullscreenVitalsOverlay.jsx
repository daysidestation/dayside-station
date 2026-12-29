import React, { useMemo, useState, useCallback, useRef, useLayoutEffect } from 'react';
import PropTypes from 'prop-types';
import { useFitnessContext } from "../../context/FitnessContext.jsx";
import { DaysideMediaPath } from '@/lib/api.mjs';
import { genericGuestImageId, isGenericGuestProfileId } from "../../lib/guestPlaceholders.js";
import CircularUserAvatar from "../../components/CircularUserAvatar.jsx";
import { resolveParticipantGovernanceStatuses } from "../../hooks/useGovernanceDisplay.js";
import RpmDeviceAvatar from "../../components/RpmDeviceAvatar.jsx";
import StepMatVitalsTile from "../../components/StepMatVitalsTile.jsx";
import { GENERIC_EQUIPMENT_FALLBACK_SRC, PunchingBallGlyph } from "../../shared/EquipmentGlyph.jsx";
import { DEFAULT_ANONYMOUS_HR_HARD_FLOOR_BPM } from "../../hooks/fitness/ParticipantRoster.js";
import { resolveUserZone } from "./resolveUserZone.js";
import { EquipmentReading } from "../RiderEquipment.jsx";
import { bikeReading, combineBikeSensors, equipmentClaims, groupRiderEquipment, riderAliases } from "../riderEquipment.js";
import "./FullscreenVitalsOverlay.scss";
import { fullscreenVitalsLayout } from "./fullscreenVitalsLayout.js";
import { isStepMatInUse } from "../../hooks/fitness/PressureMatActivityTracker.js";
import { isPunchingBallShown } from "../../hooks/fitness/PunchingBallActivityTracker.js";

// Stable empty default: a fresh {} per render would re-run every effect that lists it.
const NO_PUNCHING_BALLS = Object.freeze({});

const RPM_COLOR_MAP = {
  red: '#ff6b6b',
  orange: '#ff922b',
  yellow: '#f0c836',
  green: '#51cf66',
  blue: '#6ab8ff'
};

const withAlpha = (hexColor, alpha = 0.9) => {
  if (!hexColor || typeof hexColor !== 'string') {
    return `rgba(0, 0, 0, ${alpha})`;
  }
  const normalized = hexColor.trim();
  if (!normalized.startsWith('#') || (normalized.length !== 7 && normalized.length !== 4)) {
    return `rgba(0, 0, 0, ${alpha})`;
  }
  const expand = normalized.length === 4
    ? `#${normalized[1]}${normalized[1]}${normalized[2]}${normalized[2]}${normalized[3]}${normalized[3]}`
    : normalized;
  const r = parseInt(expand.slice(1, 3), 16);
  const g = parseInt(expand.slice(3, 5), 16);
  const b = parseInt(expand.slice(5, 7), 16);
  if ([r, g, b].some(Number.isNaN)) {
    return `rgba(0, 0, 0, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

const getProfileSlug = (user) => {
  if (!user) return 'user';
  if (user.id) return user.id;
  if (user.name) {
    return user.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'user';
  }
  return 'user';
};

const FullscreenVitalsOverlay = ({ visible = false, governanceStateOverride = undefined }) => {
  const fitnessCtx = useFitnessContext();
  const [anchor, setAnchor] = useState('right');
  const overlayRef = useRef(null);
  const [parentSize, setParentSize] = useState({ width: 0, height: 0 });
  const {
    heartRateDevices = [],
    rpmDevices = [],
    getUserByDevice,
    activeHeartRateParticipants = [],
    participantRoster = [],
    participantsByDevice,
    deviceAssignments = [],
    getDeviceAssignment,
    userCurrentZones,
    zones,
    users: _allUsers = [],
    usersConfigRaw = {},
    equipment = [],
    deviceConfiguration,
    resolveDisplayZone,
    pressureMatActivities = {},
    punchingBallActivities = NO_PUNCHING_BALLS
  } = fitnessCtx || {};

  const cycleChallenge = fitnessCtx?.governanceState?.challenge || null;
  // Start badges follow the player's bypass-aware snapshot when given one
  // (bypassed → isGoverned:false → no badges); `undefined` falls back to context.
  const badgeGovernanceState = governanceStateOverride !== undefined
    ? governanceStateOverride
    : fitnessCtx?.governanceState;
  const governanceStatuses = useMemo(
    () => resolveParticipantGovernanceStatuses(badgeGovernanceState),
    [badgeGovernanceState]
  );
  const boostContributions = (cycleChallenge?.type === 'cycle' && cycleChallenge.boostContributions)
    ? cycleChallenge.boostContributions
    : null;

  const equipmentMap = useMemo(() => {
    const map = {};
    if (Array.isArray(equipment)) {
      equipment.forEach((item) => {
        if (!item) return;
        const equipmentId = item.id || String(item.cadence || item.speed || item.ble || '');
        for (const id of [item.cadence].flat()) {
          if (id == null) continue;
          map[String(id).trim()] = {
            cadence: item.cadence,
            name: item.name || String(item.cadence),
            type: item.type,
            id: equipmentId
          };
        }
        if (item.speed != null) {
          map[String(item.speed)] = {
            name: item.name || String(item.speed),
            type: item.type,
            id: equipmentId
          };
        }
        if (item.ble != null) {
          map[String(item.ble)] = {
            name: item.name || String(item.ble),
            type: item.type,
            id: equipmentId
          };
        }
      });
    }
    return map;
  }, [equipment]);

  // A picker change can re-render without a fresh sensor snapshot. Resolve
  // both the visible identity and the claim aliases from that same assignment.
  const visibleStraps = (Array.isArray(heartRateDevices) ? heartRateDevices : [])
    .filter((device) => {
      if (!device || device.deviceId == null) return false;
      // Mirror the roster's hard floor: a sub-hard-floor reading on a device
      // with no resolved user is drawer-strap noise — hide it in fullscreen too.
      const mapped = getUserByDevice?.(device.deviceId) || null;
      const hr = Number.isFinite(device.heartRate) ? device.heartRate : null;
      if (!mapped && hr != null && hr < DEFAULT_ANONYMOUS_HR_HARD_FLOOR_BPM) return false;
      return true;
    });

  // Suppress a secondary strap only while its roster primary is visible
  // and still represents the owner. Guest picks can precede roster updates.
  const assignmentFor = id => deviceAssignments?.find(entry => String(entry?.deviceId) === id)
    || getDeviceAssignment?.(id);
  const secondary = new Set();
  for (const participant of participantRoster || []) {
    const primary = String(participant?.hrDeviceId);
    if (!participant?.hrDeviceIds?.length || participant.isGuest ||
        !visibleStraps.some(device => String(device.deviceId) === primary) || assignmentFor(primary)) continue;
    for (const id of participant.hrDeviceIds) {
      if (String(id) !== primary) secondary.add(String(id));
    }
  }
  const hrItems = visibleStraps
    .filter(device => !secondary.has(String(device.deviceId)) || assignmentFor(String(device.deviceId)))
    .map((device) => {
      const id = String(device.deviceId);
      const user = getUserByDevice?.(device.deviceId) || null;
      const participant = participantRoster?.find(p => String(p?.hrDeviceId) === id)
        || participantsByDevice?.get?.(id) || participantsByDevice?.[id]
        || activeHeartRateParticipants?.find(p => String(p?.deviceId) === id);
      const assignment = assignmentFor(id);
      const ids = riderAliases(participant, assignment, user);
      // An old roster entry or the strap owner may still be present.
      const current = !assignment || ids.includes(participant?.id) || ids.includes(participant?.profileId)
        ? participant : null;
      const profileId = assignment?.metadata?.profileId || assignment?.metadata?.candidateId
        || assignment?.occupantSlug || current?.profileId || current?.id || assignment?.occupantId
        || (assignment ? 'user' : user?.id);
      const name = assignment?.occupantName || assignment?.metadata?.name || current?.name
        || (assignment ? 'Guest' : user?.name);
      const boostId = boostContributions && ids.find(key => Number.isFinite(boostContributions[key]));
      const statusBadge = ids.map(key => governanceStatuses[String(key).trim().toLowerCase()]).find(Boolean);
      const hrValid = Number.isFinite(device?.heartRate) && device.heartRate > 0;
      const shownHeartRate = hrValid ? Math.round(device.heartRate) : null;
      // Ring colour and gauge: ONE display record from the BPM this avatar
      // prints (FitnessContext.resolveDisplayZone), so they cannot disagree
      // with it or with the rider's card. resolveUserZone only covers a strap
      // the record cannot place (no reading, no held zone).
      const display = typeof resolveDisplayZone === 'function'
        ? resolveDisplayZone({ profileId, name, heartRate: shownHeartRate })
        : null;
      const zoneInfo = display?.zoneId
        ? { id: display.zoneId, color: display.zoneColor }
        : resolveUserZone(name, device, { userCurrentZones, zones, usersConfigRaw });
      const progressValue = display?.zoneId && display.showBar && Number.isFinite(display.progress)
        ? Math.max(0, Math.min(1, display.progress))
        : null;
      const profileSlug = isGenericGuestProfileId(profileId)
        ? genericGuestImageId(assignment?.metadata?.ageClass)
        : profileId || getProfileSlug(user);
      const avatarSrc = DaysideMediaPath(`/static/img/users/${profileSlug}`);
      const effectiveZoneColor = zoneInfo.color || 'rgba(128, 128, 128, 0.6)';
      const userHrInactive = user?.currentData?.hrInactive ?? false;
      const isInactive = userHrInactive || device.inactiveSince || device.connectionState !== 'connected' || !hrValid;

      return {
        deviceId: device.deviceId,
        ids,
        name: name || id,
        avatarSrc,
        zoneId: zoneInfo.id,
        zoneColor: effectiveZoneColor,
        heartRate: shownHeartRate,
        isInactive,
        progressValue,
        boostBadge: boostId
          ? `×${(1 + boostContributions[boostId]).toFixed(1)}`
          : null,
        statusBadge: statusBadge || null
      };
    });

  const cadenceConfig = deviceConfiguration?.cadence || {};
  const rpmMeters = combineBikeSensors(rpmDevices, equipmentMap, fitnessCtx?.fitnessSessionInstance)
    .map((device) => {
      const isJumprope = device.type === 'jumprope';
      const equipmentConfig = isJumprope
        ? (equipment.find((e) => e.ble === device.deviceId) || equipmentMap[String(device.deviceId)])
        : equipmentMap[String(device.deviceId)];
      const equipmentId = equipmentConfig?.id || String(device.deviceId);
      const avatarSrc = DaysideMediaPath(`/static/img/equipment/${equipmentId}`);
      const rpm = Math.max(0, Math.round(device.cadence || 0));
      const animationDuration = rpm > 0 ? `${270 / rpm}s` : '0s';
      const colorKey = cadenceConfig[String(device.deviceId)];
      const resolvedRingColor = colorKey
        ? (RPM_COLOR_MAP[colorKey] || colorKey)
        : RPM_COLOR_MAP.orange;
      const overlayBg = withAlpha(resolvedRingColor, 0.9);

      return {
        deviceId: device.deviceId,
        reading: bikeReading(device, equipmentConfig),
        rpm,
        avatarSrc,
        animationDuration,
        ringColor: resolvedRingColor,
        overlayBg
      };
    });

  // Same admission rule as the panel card: a mat is shown only while it is in
  // use (a step or stomp within STEP_MAT_CARD_IDLE_MS). Re-judged on each
  // timeline tick so a mat put away leaves without a new packet arriving.
  const timelineTicks = Number(fitnessCtx?.timelineTimebase?.tickCount) || 0;
  const matReadings = useMemo(() => {
    const now = Date.now();
    return Object.values(pressureMatActivities || {})
      .filter((snapshot) => isStepMatInUse(snapshot, now))
      .map((snapshot) => {
        const equipmentEntry = (Array.isArray(equipment) ? equipment : [])
          .find((entry) => String(entry?.id) === String(snapshot.equipmentId)) || null;
        return {
          equipmentId: snapshot.equipmentId,
          name: equipmentEntry?.name || 'Step Mat',
          kind: 'mat',
          snapshot,
          stepsPerMinute: Number(snapshot.stepsPerMinute) || 0,
          sessionSteps: Number(snapshot.sessionSteps) || 0,
          sessionStomps: Number(snapshot.sessionStomps) || 0,
          isInactive: !snapshot.active || !snapshot.online,
        };
      });
  }, [pressureMatActivities, equipment, timelineTicks]);

  // Punching balls: the same tile, shown from the first punch of the session
  // to its end (a sleeping ball keeps its numbers), like the roster card.
  const ballReadings = useMemo(() => {
    return Object.values(punchingBallActivities || {})
      .filter(isPunchingBallShown)
      .map((snapshot) => {
        const equipmentEntry = (Array.isArray(equipment) ? equipment : [])
          .find((entry) => String(entry?.id) === String(snapshot.equipmentId)) || null;
        const name = equipmentEntry?.name || snapshot.deviceName || 'Punching Ball';
        const ppm = Number(snapshot.punchesPerMinute) || 0;
        const punches = Number(snapshot.sessionPunches) || 0;
        const peak = Number.isFinite(snapshot.peakForce) ? snapshot.peakForce : null;
        return {
          equipmentId: snapshot.equipmentId,
          name,
          kind: 'ball',
          snapshot,
          ppm,
          punches,
          peak,
          isInactive: !snapshot.active,
          ariaLabel: `${name}: ${ppm} punches per minute, ${punches} punches${peak == null ? '' : `, peak ${peak}`}`,
        };
      });
  }, [punchingBallActivities, equipment]);

  const readings = [...rpmMeters.map(item => item.reading).filter(Boolean), ...matReadings, ...ballReadings];
  const claims = equipmentClaims(readings, fitnessCtx?.fitnessSessionInstance);
  const { byDevice, standalone } = groupRiderEquipment(hrItems, readings, id => claims.get(id));
  const rpmItems = rpmMeters.filter(item => !item.reading || standalone.includes(item.reading));
  const matItems = standalone.filter(item => item.kind === 'mat');
  const ballItems = standalone.filter(item => item.kind === 'ball');
  const standaloneAvatar = ({ equipmentId }) => {
    const claim = claims.get(equipmentId);
    return claim ? DaysideMediaPath(`/static/img/users/${claim}`) : null;
  };
  const equipmentTiles = matItems.length + ballItems.length;
  const hasItems = Boolean(hrItems.length || rpmItems.length || equipmentTiles);
  useLayoutEffect(() => {
    const parent = overlayRef.current?.parentElement;
    if (!visible || !hasItems || !parent) return undefined;
    const measure = () => {
      const rect = parent.getBoundingClientRect();
      setParentSize({ width: parent.clientWidth || rect.width, height: parent.clientHeight || rect.height });
    };
    measure();
    // Observe the unscaled parent, never the transformed overlay itself.
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [visible, hasItems]);
  const layout = fullscreenVitalsLayout({
    ...parentSize,
    heartRates: hrItems.length,
    equipment: rpmItems.length + equipmentTiles,
    pillCounts: hrItems.map(item => byDevice.get(item.deviceId)?.length || 0),
  });

  const handleToggleAnchor = useCallback((event) => {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    setAnchor((prev) => (prev === 'right' ? 'left' : 'right'));
  }, []);

  if (!visible || !hasItems) {
    return null;
  }

  const overlayClassName = `fullscreen-vitals-overlay anchor-${anchor}`;

  return (
    <div
      ref={overlayRef}
      className={overlayClassName}
      style={{
        '--vitals-columns': layout.columns,
        width: layout.width,
        height: layout.height,
        transform: `scale(${layout.scale})`,
        visibility: layout.scale > 0 ? 'visible' : 'hidden',
      }}
      aria-hidden={!visible}
      onClick={handleToggleAnchor}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          handleToggleAnchor(event);
        }
      }}
    >
      {hrItems.length > 0 && (
        <div className={`fullscreen-vitals-group hr-group count-${hrItems.length}`}>
          {hrItems.map((item) => (
            <div key={item.deviceId} className="vital-rider">
              <CircularUserAvatar
                name={item.name}
                avatarSrc={item.avatarSrc}
                fallbackSrc={DaysideMediaPath('/static/img/users/user')}
                heartRate={item.heartRate}
                zoneId={item.zoneId}
                zoneColor={item.zoneColor}
                progress={item.progressValue}
                className={item.isInactive ? 'inactive' : ''}
                showIndicator={item.progressValue !== null}
                boostBadge={item.boostBadge}
                statusBadge={item.statusBadge}
              />
              {byDevice.get(item.deviceId)?.map(reading => (
                <div key={reading.equipmentId}>
                  <span className="vital-equipment-name">{reading.name} </span>
                  <EquipmentReading reading={reading} mode="fullscreen" />
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {(rpmItems.length > 0 || equipmentTiles > 0) && <div className="fullscreen-vitals-group equipment-group">
      {rpmItems.length > 0 && (
        <div className={`fullscreen-vitals-group rpm-group count-${rpmItems.length}`}>
          {rpmItems.map((item) => (
            <RpmDeviceAvatar
              key={`rpm-${item.deviceId}`}
              baseClassName={null}
              className="vital-rpm"
              rpm={item.rpm}
              animationDuration={item.animationDuration}
              avatarSrc={item.avatarSrc}
              avatarAlt=""
              style={{
                '--rpm-ring-color': item.ringColor,
                '--rpm-overlay-bg': item.overlayBg
              }}
              fallbackSrc={GENERIC_EQUIPMENT_FALLBACK_SRC}
              renderValue={(value) => (Number.isFinite(value) ? value : 0)}
            />
          ))}
        </div>
      )}
      {equipmentTiles > 0 && (
        <div className={`fullscreen-vitals-group mat-group count-${equipmentTiles}`}>
          {ballItems.map((item) => (
            <StepMatVitalsTile
              key={`ball-${item.equipmentId}`}
              className="punching-ball-tile"
              name={item.name}
              avatarSrc={standaloneAvatar(item)}
              stepsPerMinute={item.ppm}
              sessionSteps={item.punches}
              sessionStomps={item.peak}
              isInactive={item.isInactive}
              glyph={PunchingBallGlyph}
              rateUnit="PPM"
              totalLabel="punches"
              secondaryLabel="peak"
              ariaLabel={item.ariaLabel}
            />
          ))}
          {matItems.map((item) => (
            <StepMatVitalsTile
              key={`mat-${item.equipmentId}`}
              name={item.name}
              avatarSrc={standaloneAvatar(item)}
              stepsPerMinute={item.stepsPerMinute}
              sessionSteps={item.sessionSteps}
              sessionStomps={item.sessionStomps}
              isInactive={item.isInactive}
            />
          ))}
        </div>
      )}
      </div>}
    </div>
  );
};

FullscreenVitalsOverlay.propTypes = {
  visible: PropTypes.bool,
  // Bypass-aware governance snapshot from the player; undefined → context.
  governanceStateOverride: PropTypes.object
};

export default FullscreenVitalsOverlay;
