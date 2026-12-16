import React from 'react';
import { Avatar } from '@mantine/core';
import { IconUser } from '@tabler/icons-react';
import { DaysideMediaPath } from '../../../lib/api.mjs';

/**
 * A household member's photo. While it loads, or if there is none, Mantine
 * shows the child: a person icon, never initials in a coloured circle.
 */
export function MemberAvatar({ id, name, size = 26 }) {
  const src = id ? DaysideMediaPath(`/static/img/users/${encodeURIComponent(id)}`) : null;
  return (
    <Avatar size={size} radius="xl" src={src} alt={name || id}>
      <IconUser size={Math.round(size * 0.6)} aria-hidden="true" />
    </Avatar>
  );
}

export default MemberAvatar;
