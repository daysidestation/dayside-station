import React, { useState } from 'react';
import { Button, Group, NativeSelect, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { ContentCombobox } from '../../../../../__capabilities/content-catalog/browser/picker.mjs';

const actions = {
  ambience: 'Ambience',
  play: 'Play now',
  'play-next': 'Play next',
  queue: 'Add to queue',
  scene: 'Activate scene',
  'ha-service': 'Call Home Assistant service',
  open: 'Open page',
  clear: 'Clear screen',
  script: 'Run script',
};
const choices = (labels) => Object.entries(labels).map(([value, label]) => ({ value, label }));
const playback = ['play', 'play-next', 'queue'];
const targeted = [...playback, 'open', 'clear'];
const entity = /^[a-z0-9_]+\.[a-z0-9_-]+$/i;

export function mediaAssignment(item) {
  const types = [item?.type, item?.metadata?.type, item?.mediaType].filter(Boolean);
  if (!types.some((type) => ['book', 'album', 'audiobook'].includes(type))) return null;
  const contentId = item?.id?.replace(/^c:/, '');
  return /^plex:[^\s:][^\s]{0,62}$/.test(contentId) ? { contentId } : null;
}

function libraryResults(items) {
  return items.filter(mediaAssignment);
}

function libraryLabels(item) {
  const credit = item.artist || item.author || item.metadata?.parentTitle;
  return { subtitle: [credit, item.id].filter(Boolean).join(' · ') };
}

const levelLabels = { silent: 'Silent', ambient: 'Ambient', active: 'Active' };
function selections(rooms, fields) {
  const room = rooms.find(r => r.id === fields.target);
  const level = room?.levels.find(l => l.id === fields.level);
  const theme = level?.themes.find(t => t.id === fields.theme);
  return { room, level, theme };
}

function AmbienceSelect({ label, value = '', options, onChange }) {
  const data = options.map(({ id, label }) => ({ value: id, label }));
  if (!data.some(option => option.value === value)) {
    data.unshift({ value, label: value ? value + ' (unavailable)' : 'Choose a ' + label.toLowerCase(), disabled: true });
  }
  return <NativeSelect label={label} value={value} data={data} onChange={e => onChange(e.currentTarget.value)} />;
}

export function meaning({ ambienceSummary, trigger, personId, contentId, title }, readers = [], rooms = []) {
  if (trigger?.action === 'ambience') {
    if (ambienceSummary) return ambienceSummary;
    const { room, level, theme } = selections(rooms, trigger);
    const unavailable = id => id + ' (unavailable)';
    return ['Ambience', room?.label || unavailable(trigger.target),
      level ? levelLabels[level.id] : unavailable(trigger.level),
      trigger.theme ? theme?.label || unavailable(trigger.theme) :
        level?.automatic === false ? 'Automatic (unavailable)' : 'Automatic'].join(' · ');
  }
  if (trigger)
    return [
      title,
      actions[trigger.action] || trigger.action,
      ...Object.entries(trigger)
        .filter(([key]) => key !== 'action')
        .map(([key, value]) => key + ' ' + (typeof value === 'object' ? JSON.stringify(value) : value)),
    ]
      .filter(Boolean)
      .join(' · ');
  if (personId)
    return ['Person', title, personId, ...readers.map((r) => r.reader + ' → ' + r.action)]
      .filter(Boolean)
      .join(' · ');
  return contentId ? ['Media', title, contentId].filter(Boolean).join(' · ') : title || 'Unassigned';
}

function triggerAssignment(action, fields, media, rooms) {
  const trigger = { action };
  const text = (key) => fields[key]?.trim() || '';
  if (action === 'ambience') {
    const { room, level, theme } = selections(rooms, fields);
    if (!room || !level || (fields.theme || level.automatic === false) && !theme) return null;
    return { trigger: { action, target: room.id, level: level.id, ...(theme && { theme: theme.id }) } };
  }
  if (targeted.includes(action)) {
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/i.test(fields.target || '')) return null;
    trigger.target = fields.target;
  }
  if (playback.includes(action)) {
    if (!media) return null;
    trigger.contentId = media.contentId;
  } else if (action === 'open') {
    if (!text('path').startsWith('/')) return null;
    trigger.path = text('path');
  } else if (action === 'scene') {
    const scene = text('scene');
    if (!scene) return null;
    trigger.scene = scene.includes('.') ? scene : 'scene.' + scene;
  } else if (action === 'ha-service' || action === 'script') {
    if (action === 'ha-service') {
      if (!entity.test(text('service')) || (text('entity') && !entity.test(text('entity')))) return null;
      trigger.service = text('service');
      if (text('entity')) trigger.entity = text('entity');
    } else {
      if (!text('endpoint')) return null;
      trigger.endpoint = text('endpoint');
    }
    const key = action === 'script' ? 'params' : 'data';
    if (text(key)) {
      try {
        const obj = JSON.parse(text(key));
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
        trigger[key] = obj;
      } catch {
        return null;
      }
    }
  }
  return { trigger };
}

export default function NfcAssignmentForm({ detail, onSave, onCancel, saving }) {
  const [kind, setKind] = useState(detail.kind === 'unmapped' ? 'content' : detail.kind);
  const [action, setAction] = useState(detail.mapping?.trigger?.action || 'play');
  const [fields, setFields] = useState(detail.mapping?.trigger?.action === 'ambience' ? detail.mapping.trigger : {});
  const [item, setItem] = useState(null);
  const [review, setReview] = useState(null);
  const { people = [], readerActions, uid, revision } = detail;
  const rooms = detail.ambienceRooms || [];
  const { room, level } = selections(rooms, fields);
  const person = people.find((p) => p.id === fields.personId);
  const media = mediaAssignment(item);
  const assignment =
    kind === 'content'
      ? media
      : kind === 'action'
        ? triggerAssignment(action, fields, media, rooms)
        : person && { personId: person.id };
  const reset = () => {
    setFields({});
    setItem(null);
  };
  const input = (key, label, extra) => {
    const Input = ['params', 'data'].includes(key) ? Textarea : TextInput;
    return (
      <Input
        label={label}
        {...extra}
        value={fields[key] || ''}
        onChange={(e) => setFields({ ...fields, [key]: e.currentTarget.value })}
      />
    );
  };
  if (!detail.editable || !detail.canMap || !revision) return null;
  return (
    <Stack
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !saving) {
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      {review ? (
        <>
          <Text>Current · {meaning({ ...detail.mapping, title: detail.title }, readerActions, rooms)}</Text>
          <Text>
            New ·{' '}
            {meaning({ ...review, title: person?.name || item?.title }, readerActions, rooms)}
          </Text>
          <Button
            loading={saving}
            disabled={saving}
            onClick={() => onSave({ op: 'map', uid, revision, ...review })}
          >
            Confirm change
          </Button>
        </>
      ) : (
        <>
          <NativeSelect
            label="Assignment type"
            data={choices({ content: 'Media', person: 'Person', action: 'Triggers' })}
            value={kind}
            onChange={(e) => {
              reset();
              setKind(e.currentTarget.value);
            }}
          />
          {kind === 'person' && (
            <NativeSelect
              label="Household member"
              value={fields.personId || ''}
              data={[
                { value: '', label: 'Choose a person' },
                ...people.map((p) => ({ value: p.id, label: p.name + ' · ' + p.id })),
              ]}
              onChange={(e) => setFields({ personId: e.currentTarget.value })}
            />
          )}
          {kind === 'action' && (
            <>
              <NativeSelect
                label="Action"
                data={choices(actions).filter(option => option.value !== 'ambience' || rooms.length || action === 'ambience')}
                value={action}
                onChange={(e) => {
                  reset();
                  setAction(e.currentTarget.value);
                }}
              />
              {action === 'ambience' && (
                <>
                  <AmbienceSelect label="Room" value={fields.target} options={rooms}
                    onChange={target => setFields({ target })} />
                  {room && <AmbienceSelect label="Level" value={fields.level}
                    options={room.levels.map(l => ({ id: l.id, label: levelLabels[l.id] }))}
                    onChange={level => setFields({ target: room.id, level })} />}
                  {level && (level.themes.length > 0 || fields.theme || level.automatic === false) && (
                    <AmbienceSelect label="Theme" value={fields.theme}
                      options={[...(level.automatic === false ? [] : [{ id: '', label: 'Automatic' }]), ...level.themes]}
                      onChange={theme => setFields({ ...fields, theme })} />
                  )}
                </>
              )}
              {targeted.includes(action) &&
                input('target', 'Target', { maxLength: 32, description: 'Configured device ID' })}
              {action === 'open' && input('path', 'Path', { maxLength: 500, placeholder: '/…' })}
              {action === 'scene' && input('scene', 'Scene', { maxLength: 128 })}
              {action === 'ha-service' && (
                <>
                  {input('service', 'Service', { placeholder: 'domain.service' })}
                  {input('entity', 'Entity (optional)', { placeholder: 'domain.name' })}
                  {input('data', 'Data (JSON)', { placeholder: '{}' })}
                </>
              )}
              {action === 'script' && (
                <>
                  {input('endpoint', 'Endpoint', { maxLength: 128, description: 'Configured endpoint name' })}
                  {input('params', 'Parameters (JSON)', { placeholder: '{}' })}
                </>
              )}
            </>
          )}
          {(kind === 'content' || (kind === 'action' && playback.includes(action))) && (
            <ContentCombobox
              key={kind + action}
              withinPortal={false}
              selectContainers
              placeholder="Find a Plex book or album"
              searchParams="source=plex&capability=listable"
              transformResults={libraryResults}
              resultRowLabels={libraryLabels}
              value={item?.id || ''}
              onChange={(id, result) => setItem(result ? { ...result, id } : null)}
            />
          )}
          <Group>
            <Button disabled={!assignment || saving} onClick={() => setReview(assignment)}>
              Save
            </Button>
          </Group>
        </>
      )}
      <Button variant="subtle" disabled={saving} onClick={onCancel}>
        Cancel
      </Button>
    </Stack>
  );
}
