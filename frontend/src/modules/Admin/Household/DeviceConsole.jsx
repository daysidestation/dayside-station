import { GridShape, TableShape, VideoShape } from '../../../lib/ui/LoadingLayouts.jsx';
import { DataSlot } from '../../../lib/ui/DataSlot.jsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRefreshableRead } from '../../../lib/hooks/useRefreshableRead.js';
import { useVisibleRefresh } from '../../../lib/hooks/useVisibleRefresh.js';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Accordion,
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Code,
  Divider,
  Grid,
  Group,
  NumberInput,
  Paper,
  ScrollArea,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconArrowBack,
  IconBulb,
  IconDeviceDesktopCog,
  IconDownload,
  IconExternalLink,
  IconMessage,
  IconPhoto,
  IconPlayerPlay,
  IconRefresh,
  IconReload,
  IconSettings,
  IconVolume,
} from '@tabler/icons-react';
import { ConfirmModal } from '../../../lib/ui/ConfirmModal.jsx';
import { useKeyedSubmission } from '../../../lib/ui/useKeyedSubmission.js';
import { notifyFailure, notifySuccess } from '../shared/feedback.js';
import deviceConsoleApi from './deviceConsoleApi.js';
import DeviceSessionPanel from './DeviceSessionPanel.jsx';
import { useSettledNumber } from './useSettledNumber.js';
import { LOCK_WORDS, when } from './devicesModel.js';
import { createSerializer } from '@shared-contracts/intent/serialize.mjs';
import getLogger from '../../../lib/logging/Logger.js';
import './DeviceConsole.scss';

const CONFIRMATIONS = Object.freeze({
  'restart-app': ['Restart the kiosk app?', 'The kiosk app will briefly leave and restart the current page.', 'Restart app'],
  'reset-webview': ['Reset WebView?', 'The current page renderer will be recreated.', 'Reset WebView'],
  'kiosk-unlock': ['Unlock kiosk mode?', 'This allows someone at the device to leave the kiosk experience.', 'Unlock kiosk'],
  'maintenance-enable': ['Enable maintenance mode?', 'This exposes device maintenance controls at the kiosk.', 'Enable maintenance'],
  'owner-resume': ['Turn the full lock back on?', 'Nobody will be able to leave the kiosk at the device. If its app fails again, it lets go of the lock again.', 'Turn on full lock'],
  reboot: ['Reboot device?', 'The device will be unavailable for about a minute.', 'Reboot'],
});

function humanize(key) {
  return String(key)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]/g, ' ')
    .replace(/^./, value => value.toUpperCase());
}

function reported(value, suffix = '') {
  if (value === null || value === undefined || value === '') return 'Not reported';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') return JSON.stringify(value);
  return `${value}${suffix}`;
}

function formatBytes(value) {
  if (value === null || value === undefined || value === '') return 'Not reported';
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return reported(value);
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / (1024 ** unitIndex)).toFixed(unitIndex >= 3 ? 1 : 0)} ${units[unitIndex]}`;
}

function binaryState(value, whenTrue, whenFalse, fallback = 'Not reported') {
  if (value === true) return whenTrue;
  if (value === false) return whenFalse;
  return fallback;
}

function formatTemperature(value) {
  const temperature = Number(value);
  if (!Number.isFinite(temperature) || temperature <= 0) return 'Temperature not reported';
  const celsius = temperature > 100 ? temperature / 10 : temperature;
  return `${celsius.toFixed(celsius % 1 ? 1 : 0)}°C`;
}

function SummaryCard({ label, value, detail }) {
  return (
    <Paper p="sm" withBorder className="device-console__summary-card">
      <Text size="xs" c="dimmed" tt="uppercase" fw={600}>{label}</Text>
      <Text size="sm" fw={600} lineClamp={2}>{reported(value)}</Text>
      {detail && <Text size="xs" c="dimmed" lineClamp={2}>{detail}</Text>}
    </Paper>
  );
}

const LOCK_FIXES = {
  update: 'Update its app to fix this.',
  pair: 'Pair it again to fix this.',
};

/** What the lock watch last found, and the fix. It says more than the kiosk's own "locked", which is true of a half lock too. */
function LockCard({ lock, supports, run, loadingActions }) {
  const now = Date.now();
  const bad = ['not-locked', 'cannot-watch'].includes(lock.state);
  return (
    <Paper p="sm" withBorder className="device-console__summary-card">
      <Text size="xs" c="dimmed" tt="uppercase" fw={600}>Lock</Text>
      <Text size="sm" fw={600} c={bad ? 'red' : undefined}>{LOCK_WORDS[lock.state]}</Text>
      {lock.text && <Text size="xs">{[lock.text, LOCK_FIXES[lock.fix]].filter(Boolean).join(' ')}</Text>}
      {lock.checkedAt && <Text size="xs" c="dimmed">Checked {when(lock.checkedAt, now)}{bad && lock.since ? `, like this since ${when(lock.since, now).replace(/^(at|on) /, '')}` : ''}</Text>}
      {lock.fix === 'resume' && supports('owner-resume') && (
        <Box mt={6}><ActionButton action="owner-resume" label="Turn on full lock" run={run} loadingActions={loadingActions} /></Box>
      )}
    </Paper>
  );
}

function ControlPanel({ title, icon, children }) {
  return (
    <Paper p="md" withBorder>
      <Stack gap="md">
        <Group gap="xs">
          {icon}
          <Text fw={600}>{title}</Text>
        </Group>
        {children}
      </Stack>
    </Paper>
  );
}

function ActionButton({ action, label, run, loadingActions, ...props }) {
  return (
    <Button
      size="xs"
      variant="light"
      loading={Boolean(loadingActions[action])}
      onClick={() => run(action)}
      {...props}
    >
      {label}
    </Button>
  );
}

function DeviceConsole() {
  const { deviceId } = useParams();
  return <DeviceConsoleBody key={deviceId} deviceId={deviceId} />;
}

function DeviceConsoleBody({ deviceId }) {
  const navigate = useNavigate();
  const [status, setStatus] = useState(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState('');
  const [settings, setSettings] = useState([]);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState('');
  const [settingsFilter, setSettingsFilter] = useState('');
  const [detailFilter, setDetailFilter] = useState('');
  const [draftSettings, setDraftSettings] = useState({});
  const { pending: settingSaving, run: submitSetting } = useKeyedSubmission();
  const [screenshotUrl, setScreenshotUrl] = useState('');
  const [screenshotCapturedAt, setScreenshotCapturedAt] = useState('');
  const [screenshotLoading, setScreenshotLoading] = useState(false);
  const [screenshotError, setScreenshotError] = useState('');
  const [autoScreenshot, setAutoScreenshot] = useState(false);
  const [loadingActions, setLoadingActions] = useState({});
  const [actionError, setActionError] = useState('');
  const [pendingConfirmation, setPendingConfirmation] = useState(null);
  const deviceLabel = status?.device?.name || deviceId;
  const brightnessWords = useCallback(() => `${deviceLabel}'s brightness didn't change`, [deviceLabel]);
  const volumeWords = useCallback(() => `${deviceLabel}'s volume didn't change`, [deviceLabel]);
  // One command at a time per device (newest-wins, `serialize.mjs`): brightness and volume share
  // it, each with its own waiting slot.
  const deviceSender = useMemo(() => createSerializer({ logger: getLogger().child({ component: 'device-console', deviceId }) }), [deviceId]);
  const brightness = useSettledNumber({ field: 'brightness', tolerance: 2, wordsFor: brightnessWords, serializer: deviceSender });
  const volume = useSettledNumber({ field: 'volume', tolerance: 2, wordsFor: volumeWords, serializer: deviceSender });
  const { read: readBrightness } = brightness;
  const { read: readVolume } = volume;
  const [targetUrl, setTargetUrl] = useState('');
  const [speech, setSpeech] = useState('');
  const [speechLocale, setSpeechLocale] = useState('');
  const [overlay, setOverlay] = useState('');
  const [packageName, setPackageName] = useState('');
  const screenshotObjectUrlRef = useRef('');

  const readStatus = useCallback(async (isCurrent, signal) => {
    const startedAt = Date.now();
    try {
      const result = await deviceConsoleApi.status(deviceId, { signal });
      if (!isCurrent()) return;
      setStatus(result);
      setStatusError('');
      readBrightness(result.summary?.brightness, startedAt);
      readVolume(result.summary?.volume, startedAt);
      if (result.summary?.currentUrl) setTargetUrl(current => current || result.summary.currentUrl);
    } catch (error) {
      if (isCurrent()) setStatusError(error.message || 'Unable to reach the device');
    } finally {
      if (isCurrent()) setStatusLoading(false);
    }
  }, [deviceId, readBrightness, readVolume]);
  const { reload: reloadStatus } = useRefreshableRead(readStatus);
  const refreshStatus = useCallback(({ quiet = false } = {}) => {
    if (!quiet) setStatusLoading(true);
    return reloadStatus();
  }, [reloadStatus]);

  const readSettings = useCallback(async (isCurrent, signal) => {
    setSettingsLoading(true);
    try {
      const result = await deviceConsoleApi.settings(deviceId, { signal });
      if (!isCurrent()) return;
      setSettings(result.settings || []);
      setSettingsError('');
      return result;
    } catch (error) {
      if (isCurrent()) setSettingsError(error.message || 'Unable to read settings');
    } finally {
      if (isCurrent()) setSettingsLoading(false);
    }
  }, [deviceId]);
  const { reload: refreshSettings } = useRefreshableRead(readSettings);

  const readScreenshot = useCallback(async (isCurrent, signal) => {
    setScreenshotLoading(true);
    setScreenshotError('');
    try {
      const result = await deviceConsoleApi.screenshot(deviceId, { signal });
      if (!isCurrent()) return;
      const nextUrl = URL.createObjectURL(result.blob);
      if (screenshotObjectUrlRef.current) URL.revokeObjectURL(screenshotObjectUrlRef.current);
      screenshotObjectUrlRef.current = nextUrl;
      setScreenshotUrl(nextUrl);
      setScreenshotCapturedAt(result.capturedAt);
    } catch (error) {
      if (isCurrent() && error.name !== 'AbortError') {
        if (screenshotObjectUrlRef.current) URL.revokeObjectURL(screenshotObjectUrlRef.current);
        screenshotObjectUrlRef.current = '';
        setScreenshotUrl('');
        setScreenshotCapturedAt('');
        setScreenshotError(error.message || 'Unable to capture screenshot');
      }
    } finally {
      if (isCurrent()) setScreenshotLoading(false);
    }
  }, [deviceId]);

  const { reload: refreshScreenshot, poll: pollScreenshot } = useRefreshableRead(readScreenshot);

  useEffect(() => {
    refreshStatus();
    refreshSettings();
    refreshScreenshot();
  }, [refreshSettings, refreshScreenshot, refreshStatus]);

  useVisibleRefresh({ active: autoScreenshot, intervalMs: 5000, reload: refreshScreenshot, poll: pollScreenshot });

  useEffect(() => () => {
    if (screenshotObjectUrlRef.current) URL.revokeObjectURL(screenshotObjectUrlRef.current);
  }, []);

  const executeAction = useCallback(async (action, params = {}) => {
    setLoadingActions(current => ({ ...current, [action]: true }));
    setActionError('');
    try {
      await deviceConsoleApi.action(deviceId, action, params);
      notifySuccess({ title: 'Command sent', message: humanize(action) });
      await refreshStatus({ quiet: true });
    } catch (error) {
      setActionError(error.message || 'Command failed');
      notifyFailure({ title: 'Command failed', message: error.message });
    } finally {
      setLoadingActions(current => {
        const next = { ...current };
        delete next[action];
        return next;
      });
      setPendingConfirmation(null);
    }
  }, [deviceId, refreshStatus]);

  // Brightness and music volume are intents: the field holds what was applied until a fresh
  // status read agrees (settle rule), instead of snapping to a read that predates the command.
  const applyNumber = useCallback(async (field, action) => {
    setLoadingActions(current => ({ ...current, [action]: true }));
    setActionError('');
    let outcome = null;
    try {
      outcome = await field.apply(level => deviceConsoleApi.action(deviceId, action, { level }));
      if (outcome === 'sent') {
        notifySuccess({ title: 'Command sent', message: humanize(action) });
        await refreshStatus({ quiet: true });
      }
    } catch (error) {
      setActionError(error.message || 'Command failed');
      notifyFailure({ title: 'Command failed', message: error.message });
    } finally {
      // A superseded apply leaves the loading state to the newer apply still on its way.
      if (outcome !== 'superseded') {
        setLoadingActions(current => {
          const next = { ...current };
          delete next[action];
          return next;
        });
      }
    }
  }, [deviceId, refreshStatus]);

  const runAction = useCallback((action, params = {}) => {
    const confirmation = CONFIRMATIONS[action];
    if (confirmation) {
      setPendingConfirmation({ action, params, confirmation });
      return;
    }
    executeAction(action, params);
  }, [executeAction]);

  const saveSetting = useCallback(async (setting) => {
    const submittedValue = draftSettings[setting.key];
    return submitSetting(setting.key, async () => {
      try {
        await deviceConsoleApi.updateSetting(deviceId, setting.key, submittedValue);
        notifySuccess({ title: 'Setting applied', message: humanize(setting.key) });
        const [freshSettings] = await Promise.all([refreshSettings(), refreshStatus({ quiet: true })]);
        const savedSetting = freshSettings?.settings?.find(current => current.key === setting.key);
        if (savedSetting && Object.is(savedSetting.value, submittedValue)) {
          setDraftSettings(current => {
            if (!Object.prototype.hasOwnProperty.call(current, setting.key)
              || !Object.is(current[setting.key], submittedValue)) return current;
            const next = { ...current };
            delete next[setting.key];
            return next;
          });
        }
      } catch (error) {
        notifyFailure({ title: 'Setting failed', message: error.message });
      }
    });
  }, [deviceId, draftSettings, refreshSettings, refreshStatus, submitSetting]);

  const details = useMemo(() => Object.entries(status?.details || {})
    .filter(([key, value]) => `${key} ${reported(value)}`.toLowerCase().includes(detailFilter.toLowerCase()))
    .sort(([left], [right]) => left.localeCompare(right)), [detailFilter, status]);
  const filteredSettings = useMemo(() => settings.filter(setting => (
    `${setting.key} ${reported(setting.value)}`.toLowerCase().includes(settingsFilter.toLowerCase())
  )), [settings, settingsFilter]);
  const summary = status?.summary || {};
  const device = status?.device || { id: deviceId, name: deviceId };
  // An action the backend leaves out of `capabilities.actions` has no
  // equivalent on this device (the Android kiosk app has no screensaver). A
  // status without the list keeps every control, as before.
  const supports = action => !Array.isArray(status?.capabilities?.actions)
    || status.capabilities.actions.includes(action);
  const hasScreensaver = supports('screensaver-start') || supports('screensaver-stop');
  // The web kiosk's page controls; a native-home device (the tablet) leaves them out.
  const hasWebKiosk = supports('load-url');
  const hasKioskLock = ['kiosk-lock', 'kiosk-unlock', 'maintenance-enable', 'maintenance-disable'].some(supports);
  const connection = statusError
    ? { label: 'Offline', color: 'red' }
    : status
      ? { label: 'Online', color: 'green' }
      : { label: 'Connecting', color: 'yellow' };

  return (
    <Stack gap="md" className="device-console">
      <Anchor
        size="sm"
        onClick={() => navigate(`/admin/household/devices/${deviceId}`)}
        className="device-console__back"
      >
        <IconArrowBack size={14} /> Back to device
      </Anchor>

      <Group justify="space-between" align="flex-start">
        <Box>
          <Group gap="sm">
            <Text className="ds-page-title">{device.name || device.id}</Text>
            <Badge color={connection.color}>{connection.label}</Badge>
          </Group>
          <Text size="sm" c="dimmed">Kiosk · {device.address || 'Address unavailable'}</Text>
        </Box>
        <Button
          variant="light"
          leftSection={<IconRefresh size={16} />}
          loading={statusLoading}
          onClick={() => Promise.all([refreshStatus(), refreshSettings()])}
        >
          Refresh device
        </Button>
      </Group>

      {statusError && (
        <Alert icon={<IconAlertCircle size={16} />} color="red" title="Device status unavailable">
          {statusError}
        </Alert>
      )}
      {actionError && (
        <Alert icon={<IconAlertCircle size={16} />} color="red" title="Command failed" withCloseButton onClose={() => setActionError('')}>
          {actionError}
        </Alert>
      )}

      {/* Shown only for a device whose app has the session player. */}
      <DeviceSessionPanel deviceId={deviceId} deviceName={device.name} />

      {statusLoading && !status ? (
        <DataSlot componentId="DeviceConsoleBody" regionId="device" name="device" outcome="loading"
          placeholder={DeviceConsoleBodyDeviceShape} role="status" aria-label="Loading device" />
      ) : (
        <>
          <Grid gutter="md">
            <Grid.Col span={{ base: 12, lg: 7 }}>
              <Paper p="md" withBorder h="100%">
                <Stack gap="sm">
                  <Group justify="space-between">
                    <Group gap="xs"><IconPhoto size={18} /><Text fw={600}>Live screenshot</Text></Group>
                    <Group gap="xs">
                      <Switch
                        size="sm"
                        label="Every 5s"
                        checked={autoScreenshot}
                        onChange={event => setAutoScreenshot(event.currentTarget.checked)}
                      />
                      <Button size="xs" variant="light" loading={screenshotLoading} onClick={refreshScreenshot}>
                        Capture
                      </Button>
                    </Group>
                  </Group>
                  <Box className="device-console__screenshot-frame">
                    {screenshotUrl ? (
                      <img src={screenshotUrl} alt={`Current screen on ${device.name || device.id}`} />
                    ) : screenshotLoading ? (
                      <DataSlot componentId="DeviceConsoleBody" regionId="screenshot" name="screenshot" outcome="loading"
                        placeholder={DeviceConsoleBodyScreenshotShape} role="status" aria-label="Loading screenshot" />
                    ) : (
                      <Stack align="center" gap="xs">
                        <IconPhoto size={32} />
                        <Text size="sm" c={screenshotError ? 'red' : 'dimmed'}>
                          {screenshotError || 'No screenshot captured'}
                        </Text>
                      </Stack>
                    )}
                  </Box>
                  <Group justify="space-between">
                    <Text size="xs" c="dimmed">
                      {screenshotCapturedAt ? `Captured ${new Date(screenshotCapturedAt).toLocaleString()}` : 'Not captured'}
                    </Text>
                    {screenshotUrl && (
                      <Group gap="xs">
                        <Button component="a" href={screenshotUrl} target="_blank" size="compact-xs" variant="subtle" leftSection={<IconExternalLink size={13} />}>
                          Full size
                        </Button>
                        <Button component="a" href={screenshotUrl} download={`${deviceId}-screenshot.png`} size="compact-xs" variant="subtle" leftSection={<IconDownload size={13} />}>
                          Download
                        </Button>
                      </Group>
                    )}
                  </Group>
                </Stack>
              </Paper>
            </Grid.Col>
            <Grid.Col span={{ base: 12, lg: 5 }}>
              <Paper p="md" withBorder h="100%">
                <Stack gap="sm">
                  <Group justify="space-between">
                    <Text fw={600}>Quick controls</Text>
                    <Badge variant="dot" color={summary.screenOn ? 'green' : 'gray'}>
                      {binaryState(summary.screenOn, 'Screen on', 'Screen off', 'Screen not reported')}
                    </Badge>
                  </Group>
                  <SimpleGrid cols={{ base: 2, sm: 3, lg: 2 }} spacing="xs">
                    {supports('screen-on') && <ActionButton action="screen-on" label="Screen on" run={runAction} loadingActions={loadingActions} />}
                    {supports('screen-off') && <ActionButton action="screen-off" label="Screen off" run={runAction} loadingActions={loadingActions} />}
                    {supports('foreground') && <ActionButton action="foreground" label="Foreground" run={runAction} loadingActions={loadingActions} />}
                    {supports('load-start-url') && <ActionButton action="load-start-url" label="Start URL" run={runAction} loadingActions={loadingActions} />}
                    {supports('refresh') && <ActionButton action="refresh" label="Refresh page" run={runAction} loadingActions={loadingActions} />}
                    {supports('screensaver-start') && <ActionButton action="screensaver-start" label="Screensaver" run={runAction} loadingActions={loadingActions} />}
                  </SimpleGrid>
                  {hasWebKiosk && (
                    <>
                      <Divider />
                      <Text size="xs" c="dimmed">Current page</Text>
                      <Code block className="device-console__current-url">{reported(summary.currentUrl)}</Code>
                    </>
                  )}
                </Stack>
              </Paper>
            </Grid.Col>
          </Grid>

          <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
            <SummaryCard label="Device" value={[summary.manufacturer, summary.model].filter(Boolean).join(' ') || summary.deviceName} detail={`Android ${reported(summary.androidVersion)} · app ${reported(summary.appVersion)}`} />
            <SummaryCard label="Display" value={binaryState(summary.screenOn, 'Screen on', 'Screen off')} detail={`${reported(summary.resolution)} · brightness ${reported(summary.brightness)} · orientation ${reported(summary.orientation)}`} />
            <SummaryCard label="Power" value={summary.batteryLevel != null ? `${summary.batteryLevel}%` : null} detail={`${binaryState(summary.plugged, 'Plugged in', 'On battery')} · ${formatTemperature(summary.batteryTemperature)}`} />
            <SummaryCard label="Network" value={summary.ssid || (summary.ipAddress ? 'Connected' : null)} detail={`${reported(summary.ipAddress)} · signal ${reported(summary.wifiSignal)}`} />
            <SummaryCard label="Memory" value={summary.ramFree != null ? `${formatBytes(summary.ramFree)} free` : null} detail={summary.ramTotal != null ? `${formatBytes(summary.ramTotal)} total` : 'Not reported'} />
            <SummaryCard label="Storage" value={summary.storageFree != null ? `${formatBytes(summary.storageFree)} free` : null} detail={summary.storageTotal != null ? `${formatBytes(summary.storageTotal)} total` : 'Not reported'} />
            {status?.lock && status.lock.state !== 'not-watched' ? (
              <LockCard lock={status.lock} supports={supports} run={runAction} loadingActions={loadingActions} />
            ) : summary.lockState ? (
              <SummaryCard label="Lock" value={summary.lockState} detail={summary.lockDetail || undefined} />
            ) : (
              <SummaryCard label="Kiosk" value={binaryState(summary.kioskLocked, 'Locked', 'Unlocked')} detail={`Mode ${reported(summary.kioskMode)} · maintenance ${reported(summary.maintenanceMode)}${status?.lock ? ' · not watched' : ''}`} />
            )}
            <SummaryCard label="Foreground" value={summary.foregroundPackage} detail={hasScreensaver ? binaryState(summary.screensaver, 'Screensaver active', 'Screensaver inactive') : undefined} />
          </SimpleGrid>

          <SimpleGrid cols={{ base: 1, xl: 2 }} spacing="md">
            <ControlPanel title={hasWebKiosk ? 'Display & navigation' : 'Display'} icon={<IconBulb size={18} />}>
              {supports('set-brightness') && (
                <Group align="flex-end" wrap="nowrap">
                  <NumberInput label="Brightness" min={0} max={255} value={brightness.value} onChange={brightness.edit} description={brightness.words || (brightness.pending ? `Waiting for ${deviceLabel}…` : undefined)} flex={1} />
                  <Button onClick={() => applyNumber(brightness, 'set-brightness')} loading={Boolean(loadingActions['set-brightness'])}>Apply</Button>
                </Group>
              )}
              {supports('load-url') && (
                <Group align="flex-end" wrap="nowrap">
                  <TextInput label="Load URL" value={targetUrl} onChange={event => setTargetUrl(event.currentTarget.value)} flex={1} />
                  <Button onClick={() => runAction('load-url', { url: targetUrl })} loading={Boolean(loadingActions['load-url'])}>Load</Button>
                </Group>
              )}
              <Group gap="xs">
                {supports('screensaver-start') && <ActionButton action="screensaver-start" label="Start screensaver" run={runAction} loadingActions={loadingActions} />}
                {supports('screensaver-stop') && <ActionButton action="screensaver-stop" label="Stop screensaver" run={runAction} loadingActions={loadingActions} />}
                {supports('reset-webview') && <ActionButton action="reset-webview" label="Reset WebView" run={runAction} loadingActions={loadingActions} color="orange" />}
                {supports('restart-app') && <ActionButton action="restart-app" label="Restart app" run={runAction} loadingActions={loadingActions} color="orange" />}
              </Group>
            </ControlPanel>

            {(hasKioskLock || supports('launch-app') || supports('home-lock')) && (
            <ControlPanel title={hasKioskLock ? 'Kiosk & applications' : supports('launch-app') ? 'Lock & applications' : 'Lock'} icon={<IconDeviceDesktopCog size={18} />}>
              {supports('home-lock') && (
                <Stack gap={4}>
                  <Text size="sm" c="dimmed">
                    Lock now closes a parent&apos;s open tablet, as the padlock does. Only the parent code on the tablet opens it; a child&apos;s session is ended from the Session panel.
                  </Text>
                  <Group gap="xs">
                    <ActionButton action="home-lock" label="Lock now" run={runAction} loadingActions={loadingActions} />
                  </Group>
                </Stack>
              )}
              {hasKioskLock && (
                <Group gap="xs">
                  {supports('kiosk-lock') && <ActionButton action="kiosk-lock" label="Lock kiosk" run={runAction} loadingActions={loadingActions} />}
                  {supports('kiosk-unlock') && <ActionButton action="kiosk-unlock" label="Unlock kiosk" run={runAction} loadingActions={loadingActions} color="orange" />}
                  {supports('maintenance-enable') && <ActionButton action="maintenance-enable" label="Maintenance on" run={runAction} loadingActions={loadingActions} color="orange" />}
                  {supports('maintenance-disable') && <ActionButton action="maintenance-disable" label="Maintenance off" run={runAction} loadingActions={loadingActions} />}
                </Group>
              )}
              {supports('launch-app') && (<>
              <Group align="flex-end" wrap="nowrap">
                <TextInput
                  label="Android package"
                  description={status?.companionApps?.length ? `Configured: ${status.companionApps.join(', ')}` : 'Enter a package such as org.example.app'}
                  value={packageName}
                  onChange={event => setPackageName(event.currentTarget.value)}
                  flex={1}
                />
                <Button leftSection={<IconPlayerPlay size={15} />} onClick={() => runAction('launch-app', { package: packageName })} loading={Boolean(loadingActions['launch-app'])}>Launch</Button>
              </Group>
              {status?.companionApps?.length > 0 && (
                <Group gap="xs">
                  {status.companionApps.map(packageValue => (
                    <Button key={packageValue} size="compact-xs" variant="subtle" onClick={() => setPackageName(packageValue)}>
                      {packageValue}
                    </Button>
                  ))}
                </Group>
              )}
              </>)}
            </ControlPanel>
            )}

            <ControlPanel title="Audio & messaging" icon={<IconVolume size={18} />}>
              {supports('set-volume') && (
              <Group align="flex-end" wrap="nowrap">
                <NumberInput label="Music volume" min={0} max={100} value={volume.value} onChange={volume.edit} placeholder="unknown" description={volume.words || (volume.pending ? `Waiting for ${deviceLabel}…` : volume.value === '' ? 'unknown' : undefined)} flex={1} />
                <Button disabled={volume.value === ''} onClick={() => applyNumber(volume, 'set-volume')} loading={Boolean(loadingActions['set-volume'])}>Set</Button>
              </Group>
              )}
              {supports('speak') && (<>
              <Textarea label="Speak" value={speech} onChange={event => setSpeech(event.currentTarget.value)} maxLength={500} autosize minRows={2} />
              <Group align="flex-end" wrap="nowrap">
                <TextInput label="Locale (optional)" placeholder="en-US" value={speechLocale} onChange={event => setSpeechLocale(event.currentTarget.value)} flex={1} />
                <Button leftSection={<IconVolume size={15} />} onClick={() => runAction('speak', { text: speech, locale: speechLocale })} loading={Boolean(loadingActions.speak)}>Speak</Button>
              </Group>
              </>)}
              {supports('overlay-message') && (
                <Group align="flex-end" wrap="nowrap">
                  <Textarea label="Overlay message" description="Save an empty message to clear it" value={overlay} onChange={event => setOverlay(event.currentTarget.value)} maxLength={500} autosize minRows={2} flex={1} />
                  <Button leftSection={<IconMessage size={15} />} onClick={() => runAction('overlay-message', { text: overlay })} loading={Boolean(loadingActions['overlay-message'])}>Apply</Button>
                </Group>
              )}
            </ControlPanel>

            {supports('reboot') && (
              <ControlPanel title="Device" icon={<IconReload size={18} />}>
                <Text size="sm" c="dimmed">Reboot is sent through the Dayside Station app. The device may drop the request while it restarts.</Text>
                <Group>
                  <ActionButton action="reboot" label="Reboot device" run={runAction} loadingActions={loadingActions} color="red" />
                </Group>
              </ControlPanel>
            )}
          </SimpleGrid>

          <Accordion variant="separated" multiple defaultValue={[]}>
            <Accordion.Item value="details">
              <Accordion.Control icon={<IconDeviceDesktopCog size={18} />}>Full device information ({details.length})</Accordion.Control>
              <Accordion.Panel>
                <Stack gap="sm">
                  <TextInput placeholder="Search device information" value={detailFilter} onChange={event => setDetailFilter(event.currentTarget.value)} />
                  <ScrollArea h={420}>
                    <Table striped highlightOnHover withTableBorder>
                      <Table.Thead><Table.Tr><Table.Th>Field</Table.Th><Table.Th>Value</Table.Th></Table.Tr></Table.Thead>
                      <Table.Tbody>
                        {details.map(([key, value]) => (
                          <Table.Tr key={key}><Table.Td><Code>{key}</Code></Table.Td><Table.Td className="device-console__value">{reported(value)}</Table.Td></Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  </ScrollArea>
                </Stack>
              </Accordion.Panel>
            </Accordion.Item>

            <Accordion.Item value="settings">
              <Accordion.Control icon={<IconSettings size={18} />}>Kiosk settings ({filteredSettings.length})</Accordion.Control>
              <Accordion.Panel>
                <Stack gap="sm">
                  {settingsError && <Alert color="red">{settingsError}</Alert>}
                  <TextInput placeholder="Search settings" value={settingsFilter} onChange={event => setSettingsFilter(event.currentTarget.value)} />
                  {settingsLoading ? <DataSlot componentId="DeviceConsoleBody" regionId="settings" name="settings" outcome="loading"
                    placeholder={DeviceConsoleBodySettingsShape} role="status" aria-label="Loading settings" /> : (
                    <ScrollArea h={560}>
                      <Table striped highlightOnHover withTableBorder>
                        <Table.Thead><Table.Tr><Table.Th>Setting</Table.Th><Table.Th>Value</Table.Th><Table.Th>Access</Table.Th><Table.Th /></Table.Tr></Table.Thead>
                        <Table.Tbody>
                          {filteredSettings.map(setting => {
                            const hasDraft = Object.prototype.hasOwnProperty.call(draftSettings, setting.key);
                            const draft = hasDraft ? draftSettings[setting.key] : setting.value;
                            const dirty = hasDraft && !Object.is(draft, setting.value);
                            return (
                              <Table.Tr key={setting.key}>
                                <Table.Td><Code>{setting.key}</Code></Table.Td>
                                <Table.Td className="device-console__setting-value">
                                  {setting.sensitive ? <Text c="dimmed">••••••</Text> : setting.editable && setting.type === 'boolean' ? (
                                    <Switch aria-label={setting.key} checked={Boolean(draft)} onChange={event => setDraftSettings(current => ({ ...current, [setting.key]: event.currentTarget.checked }))} />
                                  ) : setting.editable && setting.type === 'number' ? (
                                    <NumberInput aria-label={setting.key} value={draft ?? ''} onChange={value => setDraftSettings(current => ({ ...current, [setting.key]: value }))} />
                                  ) : setting.editable ? (
                                    <TextInput aria-label={setting.key} value={draft ?? ''} onChange={event => setDraftSettings(current => ({ ...current, [setting.key]: event.currentTarget.value }))} />
                                  ) : (
                                    <Text size="sm">{reported(setting.value)}</Text>
                                  )}
                                </Table.Td>
                                <Table.Td><Badge color={setting.sensitive ? 'red' : setting.editable ? 'blue' : 'gray'}>{setting.sensitive ? 'Masked' : setting.editable ? 'Editable' : 'Read only'}</Badge></Table.Td>
                                <Table.Td>
                                  {setting.editable && (
                                    <Button
                                      aria-label={`Save ${setting.key}`}
                                      size="compact-xs"
                                      disabled={!dirty || settingSaving.has(setting.key)}
                                      loading={settingSaving.has(setting.key)}
                                      onClick={() => saveSetting(setting)}
                                    >Save</Button>
                                  )}
                                </Table.Td>
                              </Table.Tr>
                            );
                          })}
                        </Table.Tbody>
                      </Table>
                    </ScrollArea>
                  )}
                </Stack>
              </Accordion.Panel>
            </Accordion.Item>
          </Accordion>
        </>
      )}

      <ConfirmModal
        opened={Boolean(pendingConfirmation)}
        onClose={() => setPendingConfirmation(null)}
        onConfirm={() => pendingConfirmation && executeAction(pendingConfirmation.action, pendingConfirmation.params)}
        title={pendingConfirmation?.confirmation[0]}
        message={pendingConfirmation?.confirmation[1]}
        confirmLabel={pendingConfirmation?.confirmation[2]}
        loading={Boolean(pendingConfirmation && loadingActions[pendingConfirmation.action])}
      />
    </Stack>
  );
}

export default DeviceConsole;

function DeviceConsoleBodyDeviceShape() {
  return <GridShape count={2} min="18em" ratio="16 / 9" />;
}

function DeviceConsoleBodyScreenshotShape() {
  return <VideoShape />;
}

function DeviceConsoleBodySettingsShape() {
  return <TableShape count={7} columns={['35%', '45%', '20%']} />;
}
