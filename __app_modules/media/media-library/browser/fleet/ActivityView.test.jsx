// The picture a device's activities show: which item it is, for a list of devices to share a frame.
import { describe, it, expect } from 'vitest';
import { activityPicture } from './ActivityView.jsx';

const playing = (currentItem, extra = {}) => ({ id: 'media.playback', schema: 'media.playback', primary: true, payload: { state: 'playing', currentItem }, ...extra });

describe('activityPicture', () => {
  it('is the item the primary activity plays, with its picture and its shape', () => {
    const art = { url: '/p.jpg', shape: 'tall' };
    expect(activityPicture({ activities: [playing({ contentId: 'plex:1', thumbnail: '/p.jpg', art })] })).toMatchObject({ id: 'plex:1', thumbnail: '/p.jpg', art });
  });
  it('is nothing for a device with no activities, or none that is primary', () => {
    expect(activityPicture(null)).toBeNull();
    expect(activityPicture({ activities: [playing({ contentId: 'plex:1', thumbnail: '/p.jpg' }, { primary: false })] })).toBeNull();
  });
});
