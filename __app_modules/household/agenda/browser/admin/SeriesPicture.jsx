// SeriesPicture.jsx — the series' picture: shown on its card and in the
// planner header, and changed there with the Lists image picker (upload,
// browse or a web address). Menus pointing at the agenda show it too.
import React, { useRef } from 'react';
import { Avatar } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCalendar } from '@tabler/icons-react';
import { ImagePickerModal } from '../../../../../__capabilities/content-catalog/browser/admin-cards.mjs';
import { DaysideMediaPath } from '../../../../../frontend/src/lib/api.mjs';

/** A media path is served through the media route; a web address as it is. */
export function pictureSource(image) {
  if (!image) {
    return null;
  }
  return image.startsWith('/media/') ? DaysideMediaPath(image) : image;
}

/** The picture, or the calendar glyph for a series without one. */
export function SeriesAvatar({ image, title, size = 32 }) {
  const src = pictureSource(image);
  if (!src) {
    return <IconCalendar size={Math.round(size * 0.75)} stroke={1.5} aria-hidden="true" />;
  }
  return <Avatar src={src} alt={title} radius="sm" size={size} />;
}

/**
 * The image picker for the series. Each pick is saved at once (the picker
 * stays open to show it); `series.etag` is the planner's (read from the
 * series when the table has none), and each answer's ETag is used for the next pick.
 */
export function SeriesPictureModal({ opened, onClose, client, seriesId, series, onSaved, onSeries = false }) {
  const etag = useRef(null);
  const save = async (image) => {
    try {
      // On the series (Phase 10) the table carries no ETag: the series document is read for it.
      const expected = etag.current ?? (onSeries ? (await client.series(seriesId)).etag : series.etag);
      const result = await client.setSeriesImage(seriesId, image, expected);
      etag.current = result.etag;
    } catch (error) {
      etag.current = null;
      const message = error.status === 409
        ? 'The series changed on another device. Try again.'
        : error.message || 'Could not save the picture';
      notifications.show({ title: 'Picture not saved', message, color: 'red' });
    }
    await onSaved();
  };
  const close = () => {
    etag.current = null;
    onClose();
  };
  return (
    <ImagePickerModal
      opened={opened}
      onClose={close}
      currentImage={series.image || null}
      onSave={save}
    />
  );
}
