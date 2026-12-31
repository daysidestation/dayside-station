import { useState } from 'react';
import {
  IconAdjustmentsHorizontal, IconArchive, IconArrowBackUp, IconBrain, IconCalendarEvent, IconCar, IconCast, IconChartLine,
  IconCheck, IconChevronDown, IconChevronLeft, IconChevronRight, IconCircle, IconCircleFilled, IconDiamond,
  IconDeviceTv, IconDoor, IconDots, IconDownload, IconExternalLink, IconFolder, IconGasStation, IconHeart, IconLayoutGrid, IconLink,
  IconMapPin, IconMaximize, IconMenu2, IconMessageCircle, IconMusic, IconNotebook, IconNotes,
  IconPlayerPauseFilled, IconPlayerPlayFilled, IconPencil, IconPlus, IconRefresh, IconRewindBackward15,
  IconRewindForward15, IconSearch, IconShield, IconStar, IconStarFilled, IconTarget,
  IconTimeline, IconTool, IconTrash, IconVideo, IconVolume, IconVolume2, IconVolumeOff, IconX, IconDashboard,
} from '@tabler/icons-react';
import { DaysideImagePath } from '../api.mjs';

const icons = {
  archive: IconArchive,
  back: IconChevronLeft,
  brain: IconBrain,
  calendar: IconCalendarEvent,
  car: IconCar,
  cast: IconCast,
  chart: IconChartLine,
  check: IconCheck,
  chevronDown: IconChevronDown,
  circle: IconCircle,
  circleFilled: IconCircleFilled,
  close: IconX,
  dashboard: IconDashboard,
  diamond: IconDiamond,
  download: IconDownload,
  edit: IconPencil,
  expand: IconMaximize,
  external: IconExternalLink,
  folder: IconFolder,
  forward: IconChevronRight,
  fuel: IconGasStation,
  heart: IconHeart,
  home: IconDoor,
  link: IconLink,
  menu: IconMenu2,
  more: IconDots,
  mosaic: IconLayoutGrid,
  music: IconMusic,
  notebook: IconNotebook,
  notes: IconNotes,
  pause: IconPlayerPauseFilled,
  pin: IconMapPin,
  plus: IconPlus,
  play: IconPlayerPlayFilled,
  refresh: IconRefresh,
  search: IconSearch,
  settings: IconAdjustmentsHorizontal,
  service: IconTool,
  shield: IconShield,
  skipBack15: IconRewindBackward15,
  skipForward15: IconRewindForward15,
  star: IconStar,
  starFilled: IconStarFilled,
  target: IconTarget,
  timeline: IconTimeline,
  trash: IconTrash,
  undo: IconArrowBackUp,
  coach: IconMessageCircle,
  video: IconVideo,
  volume: IconVolume,
  volumeLow: IconVolume2,
  volumeOff: IconVolumeOff,
  television: IconDeviceTv,
};

function ImageIcon({ src, size, className, fallback: FallbackIcon, ...props }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return <FallbackIcon {...props} className={className} size={size} aria-hidden="true" focusable="false" />;
  }
  return (
    <img
      {...props}
      className={className}
      src={src}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      onError={() => setFailed(true)}
    />
  );
}

/** Decorative symbol. Give its surrounding control the accessible action name. */
export function UiIcon({ name, size = 16, stroke = 1.75, assetName, ...props }) {
  const Icon = icons[name];
  if (assetName) {
    const filename = /\.svg$/i.test(assetName) ? assetName : `${assetName}.svg`;
    const imageSrc = DaysideImagePath(`icons/${filename}`);
    return <ImageIcon key={imageSrc} src={imageSrc} size={size} stroke={stroke} fallback={Icon} {...props} />;
  }
  return <Icon {...props} size={size} stroke={stroke} aria-hidden="true" focusable="false" />;
}
