import { ActionIcon, Button } from '@mantine/core';
import { IconCamera, IconCpu, IconDeviceDesktop, IconDeviceMobile, IconDeviceTablet, IconDeviceTv, IconHandStop, IconHeadphones,
  IconPlayerPauseFilled, IconPlayerPlayFilled, IconPlugConnected, IconPrinter } from '@tabler/icons-react';
import { Link } from 'react-router-dom';
import { DaysideMediaPath } from '../../../lib/api.mjs';
import { dayMarks, joined, lastUse, resting, useRuns, versionText } from './devicesModel.js';
import { progressLine } from '../../../lib/deviceActivity/activityLine.js';

const ICONS = { 'shield-tv': IconDeviceTv, 'linux-pc': IconDeviceDesktop, 'android-tablet': IconDeviceTablet, phone: IconDeviceMobile,
  speaker: IconHeadphones, 'ip-camera': IconCamera, 'laser-printer': IconPrinter, display: IconDeviceTablet };
const KindIcon = ({ type }) => {
  const Icon = ICONS[type] ?? (type?.includes('relay') ? IconCpu : IconPlugConnected);
  return <Icon className="devices__icon" size={20} stroke={1.7} aria-hidden="true" />;
};

/** A device's name, which opens it. */
const DeviceLink = ({ device, selected }) => (
  <Link className="devices__name" to={`?device=${encodeURIComponent(device.id)}`} aria-current={selected === device.id || undefined}>{device.name}</Link>
);

export function PlayingRow({ device, selected, busy, onTransport }) {
  const { now } = device;
  const playing = now.state === 'playing';
  return (
    <li className="devices__row devices__row--playing">
      {now.image ? <img className="devices__art" src={DaysideMediaPath(now.image)} alt="" /> : <span className="devices__art"><KindIcon type={device.type} /></span>}
      <div className="devices__words">
        <p className="devices__title">{now.title ?? 'Something'}</p>
        <p><DeviceLink device={device} selected={selected} /></p>
        <small>{[playing ? '' : 'Paused', progressLine(now.progress)].filter(Boolean).join(', ')}</small>
      </div>
      <ActionIcon variant="default" radius="xl" className="ds-touch-target" size={44} loading={busy}
        aria-label={`${playing ? 'Pause' : 'Play'} ${device.name}`} onClick={() => onTransport(device, playing ? 'pause' : 'play')}>
        {playing ? <IconPlayerPauseFilled size={16} /> : <IconPlayerPlayFilled size={16} />}
      </ActionIcon>
    </li>
  );
}

export function LookRow({ row, selected }) {
  const [first] = row.devices;
  return (
    <li className="devices__row">
      <KindIcon type={first.type} />
      <div className="devices__words">
        <p>
          {row.devices.map((device, index) => (
            <span key={device.id}>{index > 0 && (index === row.devices.length - 1 ? ' and ' : ', ')}<DeviceLink device={device} selected={selected} /></span>
          ))}
          {' '}<span className="devices__trouble">{row.text}</span>
        </p>
        {row.note && <small>{row.note}</small>}
      </div>
    </li>
  );
}

/** A Break holding one device's controls, and the one way to end it early. */
export function BreakRow({ held, label, ending, onEnd }) {
  return (
    <li className="devices__row" data-testid={`break-${held.deviceId}`}>
      <IconHandStop className="devices__icon" size={20} stroke={1.7} aria-hidden="true" />
      <p className="devices__words">{label}</p>
      <Button size="xs" variant="light" loading={ending} onClick={onEnd}>End break</Button>
    </li>
  );
}

export function UseMarks({ now }) {
  return <div className="devices__marks" aria-hidden="true">{dayMarks(now).map(({ label, at }) => <span key={label} style={{ left: `${at * 100}%` }}>{label}</span>)}</div>;
}

export function UsedRow({ device, now, selected }) {
  const words = lastUse(device.usedAt, now);
  return (
    <li className="devices__row devices__row--used">
      <KindIcon type={device.type} />
      <div className="devices__words">
        <p><DeviceLink device={device} selected={selected} /></p>
        <small>{[words, versionText(device).replace('Version', 'version')].filter(Boolean).join(', ')}</small>
      </div>
      <svg className="devices__bar" viewBox="0 0 1000 12" preserveAspectRatio="none" role="img" aria-label={`Used in the last 24 hours, ${words}`}>
        <rect width="1000" height="12" />
        {useRuns(device.usedAt, now).map(({ from, to }) => <rect key={from} className="is-use" x={from * 1000} width={(to - from) * 1000} height="12" />)}
      </svg>
    </li>
  );
}

/** Devices with nothing to report: a name and a few words, in two columns when there is room. */
export function RestingList({ devices, now, selected }) {
  return (
    <ul className="devices__resting">
      {devices.map(device => <li key={device.id}><DeviceLink device={device} selected={selected} /><span>{resting(device, now)}</span></li>)}
    </ul>
  );
}

/** A section that stays folded to one line until someone wants it, or a search or tab points at it. */
export function FoldedSection({ title, line, open, children }) {
  return (
    <details className="devices__fold" open={open}>
      <summary><h2>{title}</h2><span>{line}</span></summary>
      {children}
    </details>
  );
}

export const namesLine = devices => joined(devices.slice(0, 3).map(d => d.name)) + (devices.length > 3 ? `, and ${devices.length - 3} more` : '');
