import React from 'react';
import { useParams, useLocation } from 'react-router-dom';
import { RoomScreen, PhoneHost } from '../../../../__capabilities/learning/browser/public.mjs';
import { SessionPicker } from '../../../../__capabilities/household-identity/browser/public.mjs';
import {
  acquireGamepadCapture,
  acquireGamepadInputHost,
  getActionBus,
  gamepadPresence,
} from '../../../../__capabilities/screen-host/browser/input.mjs';
import { CompanionPanel } from '../../../../__capabilities/gaming/browser/platform/ui/CompanionPanel.jsx';
import { PARTICIPANT_LAUNCH_API } from '../../../../__capabilities/content-catalog/portable/participant-launch.mjs';
import { buildHeaders, DaysideMediaPath } from '../../lib/api.mjs';

async function request(id, body, token, path = '') {
  const headers = token
    ? { 'X-Phone': token, 'Content-Type': 'application/json' }
    : buildHeaders(localStorage.getItem('ds_token'));
  const response = await fetch(PARTICIPANT_LAUNCH_API + '/rooms/' + encodeURIComponent(id) + path, {
    headers,
    cache: 'no-store',
    method: body ? 'POST' : 'GET',
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw Object.assign(Error('Room unavailable'), { status: response.status });
  return response.json();
}
const client = {
  read: (id, token) => request(id, undefined, token),
  command: (id, body, token) => request(id, body, token),
  disconnect: (id, token) => request(id, {}, token, '/disconnect'),
  pair: (id, invite) => request(id, { invite }, 'new', '/pair'),
};
const mediaUrl = (id) => id && DaysideMediaPath('/api/v1/stream/' + id);
const input = {
  surface: { gamepadPresence, inputs: ['select'], audio: typeof Audio !== 'undefined' },
  client,
  mediaUrl,
  SessionPicker,
  CompanionPanel,
  acquireCapture: acquireGamepadCapture,
  acquireHost: () => acquireGamepadInputHost(getActionBus()),
  avatarUrl: (avatar) =>
    avatar.kind === 'user-avatar'
      ? DaysideMediaPath('/static/img/users/' + encodeURIComponent(avatar.userId))
      : null,
  inviteUrl: (id, invite) =>
    location.origin + '/learning/host/' + encodeURIComponent(id) + '#' + encodeURIComponent(invite),
};
export function LessonRoom(props) {
  return <RoomScreen {...props} {...input} />;
}
export function LessonPhone() {
  const { roomId } = useParams();
  const { hash } = useLocation();
  return (
    <PhoneHost key={roomId} roomId={roomId} client={client} mediaUrl={mediaUrl} invite={hash.slice(1)} />
  );
}
