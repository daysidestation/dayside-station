import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Group,
  Paper,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { IconClockPlay, IconClockStop, IconPlayerPlay, IconPlayerStop } from '@tabler/icons-react';
import { ConfirmModal } from '@/lib/ui/ConfirmModal.jsx';
import ContentCombobox from '../../../../../__capabilities/content-catalog/browser/picker.mjs';
import { DaysideMediaPath } from '../../../lib/api.mjs';
import { useRefreshableRead } from '../../../lib/hooks/useRefreshableRead.js';
import { useVisibleRefresh } from '../../../lib/hooks/useVisibleRefresh.js';
import { notifyFailure, notifySuccess } from '../shared/feedback.js';
import deviceConsoleApi from './deviceConsoleApi.js';

const DURATIONS = [15, 30, 60, 120];
/** Codes that mean this device has no session player: the panel is left out. */
const NO_SESSION_PLAYER = new Set(['DAYSIDE_ANDROID_UNSUPPORTED', 'NOT_DAYSIDE_ANDROID']);
/** Snapshot states in which a cast is on the screen. */
const CAST_STATES = new Set(['playing', 'paused', 'buffering', 'loading', 'stalled']);

/** `12:05 left`, `1:02:30 left`. */
export function formatRemaining(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

function memberName(member) {
  return member?.display_name || member?.username || '';
}

/** A member's photo; Mantine draws the initials only when the photo will not load. */
function MemberAvatar({ id, name, size = 26 }) {
  const initials = (name || id || '?').split(/[\s-]+/).map(word => word[0]).join('').slice(0, 2).toUpperCase();
  return (
    <Avatar size={size} radius="xl" src={id ? DaysideMediaPath(`/static/img/users/${encodeURIComponent(id)}`) : null} alt={name || id}>
      {initials}
    </Avatar>
  );
}

/**
 * The session player of a managed tablet: who a session is for, with what,
 * for how long, and the controls to start or end one. It says nothing of the
 * tablet's lock, which the console's Lock tile shows. A device whose app has
 * no session player answers "unsupported", and the panel is not shown.
 */
export default function DeviceSessionPanel({ deviceId, deviceName }) {
  const [state, setState] = useState({ loading: true, supported: true, error: '', active: false, session: null });
  const [readAt, setReadAt] = useState(0);
  const [playback, setPlayback] = useState(null);
  const [members, setMembers] = useState([]);
  const [games, setGames] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const [person, setPerson] = useState('');
  const [kind, setKind] = useState('game');
  const [gameId, setGameId] = useState(null);
  const [video, setVideo] = useState({ id: '', title: '' });
  const [minutes, setMinutes] = useState('30');
  const [reason, setReason] = useState('');
  const [starting, setStarting] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [ending, setEnding] = useState(false);

  const readSession = useCallback(async (isCurrent, signal) => {
    try {
      const [result, snapshot] = await Promise.all([
        deviceConsoleApi.session(deviceId, { signal }),
        deviceConsoleApi.playback(deviceId, { signal }).catch(() => null),
      ]);
      if (!isCurrent()) return;
      setState({ loading: false, supported: true, error: '', active: result?.active === true, session: result?.active ? result.session : null });
      setReadAt(Date.now());
      setPlayback(snapshot);
    } catch (error) {
      if (!isCurrent() || error?.name === 'AbortError') return;
      if (NO_SESSION_PLAYER.has(error?.code) || error?.status === 501) {
        setState(current => ({ ...current, loading: false, supported: false }));
        return;
      }
      setState(current => ({ ...current, loading: false, error: error?.message || 'Unable to read the session' }));
    }
  }, [deviceId]);
  const { reload, poll } = useRefreshableRead(readSession);

  useEffect(() => { reload(); }, [reload]);
  useVisibleRefresh({ active: state.supported, intervalMs: 15_000, reload, poll });

  // The roster and the game library are read once the device is known to have a session player.
  useEffect(() => {
    if (state.loading || !state.supported) return undefined;
    const controller = new AbortController();
    deviceConsoleApi.householdMembers({ signal: controller.signal })
      .then(list => setMembers(list.filter(member => member?.type === 'family_member')))
      .catch(() => setMembers([]));
    deviceConsoleApi.gameLibrary({ signal: controller.signal })
      .then(library => setGames(library))
      .catch(() => setGames({ games: [], systems: {} }));
    return () => controller.abort();
  }, [state.loading, state.supported]);

  const remainingAtRead = state.session?.remainingMs;
  const remainingMs = typeof remainingAtRead === 'number' ? remainingAtRead - (now - readAt) : null;

  useEffect(() => {
    if (!state.active) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [state.active]);

  // When the countdown runs out, read again: the tablet ends the session itself.
  const expired = state.active && remainingMs !== null && remainingMs <= 0;
  useEffect(() => { if (expired) reload(); }, [expired, reload]);

  const gameOptions = useMemo(() => {
    const systems = games?.systems || {};
    const groups = new Map();
    for (const game of games?.games || []) {
      if (!game?.id) continue;
      const group = systems[game.system]?.label || game.system || 'Games';
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push({ value: game.id, label: game.title || game.id });
    }
    return [...groups.entries()].map(([group, items]) => ({ group, items }));
  }, [games]);
  const gameTitle = useMemo(
    () => (games?.games || []).find(game => game.id === gameId)?.title || gameId,
    [games, gameId],
  );

  if (!state.supported) return null;

  const label = deviceName || deviceId;
  const session = state.session;
  const sessionMember = members.find(member => member.username === session?.for);
  const sessionName = memberName(sessionMember) || session?.for;
  const castTitle = !state.active && playback && CAST_STATES.has(playback.state)
    ? (playback.currentItem?.title || 'something')
    : null;
  const experience = kind === 'game'
    ? (gameId ? { kind, ref: gameId, title: gameTitle } : null)
    : (video.id ? { kind, ref: video.id, title: video.title || video.id } : null);
  const canStart = Boolean(person && experience) && !starting;

  async function start() {
    if (!canStart) return;
    setStarting(true);
    try {
      await deviceConsoleApi.startSession(deviceId, {
        for: person,
        experience,
        durationMs: Number(minutes) * 60_000,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      const name = memberName(members.find(member => member.username === person)) || person;
      notifySuccess({ title: 'Session started', message: `${experience.title} for ${name}` });
      setReason('');
      await reload();
    } catch (error) {
      notifyFailure({ title: 'Session not started', message: error.message });
    } finally {
      setStarting(false);
    }
  }

  async function end() {
    setEnding(true);
    try {
      await deviceConsoleApi.endSession(deviceId);
      notifySuccess({ title: 'Session ended', message: `${label} is locked` });
      await reload();
    } catch (error) {
      notifyFailure({ title: 'End failed', message: error.message });
    } finally {
      setEnding(false);
      setConfirmEnd(false);
    }
  }

  return (
    <Paper p="md" withBorder className="device-session" data-testid="device-session-panel">
      <Stack gap="sm">
        <Group justify="space-between" wrap="nowrap">
          <Group gap="xs">
            {state.active ? <IconClockPlay size={18} /> : <IconClockStop size={18} />}
            <Text fw={600}>Session</Text>
          </Group>
          {!state.loading && (
            state.active
              ? <Badge color="green">Running</Badge>
              : <Badge color={castTitle ? 'blue' : 'gray'}>{castTitle ? 'Cast' : 'No session'}</Badge>
          )}
        </Group>

        {state.error && <Alert color="red" title="Session unavailable">{state.error}</Alert>}

        {state.active && session ? (
          <Group justify="space-between" wrap="nowrap" align="center">
            <Group gap="sm" wrap="nowrap">
              <MemberAvatar id={session.for} name={sessionName} size={36} />
              <Stack gap={0}>
                <Text size="sm" data-testid="device-session-summary">
                  For <b>{sessionName}</b> · {session.experience?.title || session.experience?.ref}
                  {remainingMs !== null && <> · {formatRemaining(remainingMs)} left</>}
                </Text>
                {session.reason && <Text size="xs" c="dimmed">{session.reason}</Text>}
              </Stack>
            </Group>
            <Button size="xs" color="red" variant="light" leftSection={<IconPlayerStop size={14} />} onClick={() => setConfirmEnd(true)}>
              End now
            </Button>
          </Group>
        ) : !state.loading && (
          <Stack gap="xs">
            <Text size="sm" c="dimmed" data-testid="device-session-summary">
              {castTitle ? `Playing ${castTitle} (cast)` : 'No session running'}
            </Text>
            <Group gap="xs" wrap="wrap" role="radiogroup" aria-label="Who is it for">
              {members.map(member => {
                const name = memberName(member);
                const chosen = person === member.username;
                return (
                  <Button
                    key={member.username}
                    size="xs"
                    radius="xl"
                    role="radio"
                    aria-checked={chosen}
                    aria-label={name}
                    variant={chosen ? 'filled' : 'default'}
                    leftSection={<MemberAvatar id={member.username} name={name} size={20} />}
                    onClick={() => setPerson(member.username)}
                  >
                    {name}
                  </Button>
                );
              })}
            </Group>
            <Group gap="xs" align="flex-end" wrap="wrap">
              <SegmentedControl
                size="xs"
                aria-label="Experience"
                value={kind}
                onChange={setKind}
                data={[{ value: 'game', label: 'Game' }, { value: 'video', label: 'Video' }]}
              />
              <SegmentedControl
                size="xs"
                aria-label="Duration"
                value={minutes}
                onChange={setMinutes}
                data={DURATIONS.map(value => ({ value: String(value), label: value < 60 ? `${value} min` : `${value / 60} h` }))}
              />
            </Group>
            {kind === 'game' ? (
              <Select
                size="xs"
                aria-label="Game"
                placeholder={games ? 'Pick a game' : 'Loading games…'}
                searchable
                data={gameOptions}
                value={gameId}
                onChange={setGameId}
                nothingFoundMessage="No game by that name"
              />
            ) : (
              <ContentCombobox
                value={video.id}
                onChange={(id, item) => setVideo({ id: id || '', title: item?.title || '' })}
                placeholder="Search for a video…"
                allowFreeform={false}
              />
            )}
            <Group gap="xs" align="flex-end" wrap="nowrap">
              <TextInput
                size="xs"
                style={{ flex: 1 }}
                aria-label="Reason"
                placeholder="Reason (optional, shown on the tablet)"
                value={reason}
                maxLength={200}
                onChange={event => setReason(event.currentTarget.value)}
              />
              <Button size="xs" leftSection={<IconPlayerPlay size={14} />} disabled={!canStart} loading={starting} onClick={start}>
                Start session
              </Button>
            </Group>
          </Stack>
        )}
      </Stack>

      <ConfirmModal
        opened={confirmEnd}
        onClose={() => setConfirmEnd(false)}
        onConfirm={end}
        title="End the session now?"
        message={`${label} goes back to the lock screen${sessionName ? ` and ${sessionName}'s time stops` : ''}.`}
        confirmLabel="End now"
        loading={ending}
      />
    </Paper>
  );
}
