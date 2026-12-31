// The mark beside each verb of the one menu table (actions/itemMenuTable.js), the same in every menu that draws it.
import {
  IconAdjustments, IconAppWindow, IconArrowDown, IconArrowsShuffle, IconArrowUp, IconCarouselHorizontal, IconCast, IconDeviceLaptop, IconDeviceMobile,
  IconDeviceRemote, IconDeviceTv, IconEye, IconEyeOff, IconHeart, IconHeartFilled, IconInfoCircle, IconNotebook, IconPhoto, IconPlayerPlay,
  IconPlayerPlayFilled, IconPlayerSkipBack, IconPlayerTrackNext, IconPlaylist, IconPlaylistAdd, IconPlaylistX, IconRowInsertTop, IconX,
} from '@tabler/icons-react';

const ICONS = {
  read: IconNotebook, readHere: IconNotebook,
  continue: IconPlayerPlay, fromStart: IconPlayerSkipBack, fromEarlier: IconPlayerPlayFilled,
  playNow: IconPlayerPlay, playHere: IconDeviceLaptop, openScreen: IconDeviceRemote, shuffle: IconArrowsShuffle,
  playNext: IconPlayerTrackNext, playFirst: IconRowInsertTop, playNextFront: IconRowInsertTop, add: IconPlaylistAdd, playOn: IconCast, addOn: IconPlaylist,
  openWindow: IconAppWindow, showBrieflyOn: IconPhoto,
  quality: IconAdjustments, details: IconInfoCircle, favourite: IconHeart, unfavourite: IconHeartFilled, putOnDisplay: IconCarouselHorizontal,
  watched: IconEye, unwatched: IconEyeOff, hide: IconPlaylistX,
  moveUp: IconArrowUp, moveDown: IconArrowDown, remove: IconX,
};
// These carry in the kind which device they are for.
const BY_START = [[/^readOn:/, IconDeviceTv], [/^(un|cancel)?keepOn:/i, IconDeviceMobile]];

/** The mark for a menu entry's kind, or null. */
export const entryIcon = (kind) => ICONS[kind] ?? BY_START.find(([start]) => start.test(kind ?? ''))?.[1] ?? null;
