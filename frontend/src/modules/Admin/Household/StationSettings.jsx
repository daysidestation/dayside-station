import React, { useState } from 'react';
import { Alert, Button, Checkbox, Group, NativeSelect, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { stationTypes } from '../../../../../shared/registration/generated/catalog.mjs';
import { resolveStationConfig, STATION_INPUT_TYPES } from '../../../../../__capabilities/screen-host/portable/stationConfig.mjs';
import { useDeviceConfig } from '../../../lib/hooks/useDeviceConfig.js';
import { SectionCard } from '../../../lib/ui/cards.jsx';

const previewTypes = [
  { value: '', label: 'Fleet only' },
  ...Object.values(stationTypes).map(({ id, label }) => ({ value: id, label })),
];
const inherit = { value: '', label: 'Inherit' };
const switches = [inherit, { value: 'true', label: 'On' }, { value: 'false', label: 'Off' }];
const fields = [
  ['diagnostics', 'Diagnostics', switches],
  ['audio.mute', 'Start muted', switches],
  ['audio.level', 'Audio level'],
  ['audio.ceiling', 'Audio ceiling'],
  ['controls.volume', 'Volume control', switches],
  ['controls.mute', 'Mute control', switches],
  ['resolution.width', 'Width (px)'],
  ['resolution.height', 'Height (px)'],
  ['input.gestures.tap', 'Tap action', [inherit, { value: 'select', label: 'Select' }]],
];

function read(block, path) {
  return path.split('.').reduce((value, key) => value?.[key], block);
}

// Drop empty parents when a field returns to inheritance, retaining unrelated settings.
function replace(block, [key, ...rest], value) {
  const next = { ...block };
  const child = rest.length ? replace(next[key], rest, value) : value;
  if (child === undefined || (rest.length && !Object.keys(child).length)) delete next[key];
  else next[key] = child;
  return next;
}

function stationNumberError(station, path) {
  const value = read(station, path);
  if (value === undefined) return null;
  if (path.startsWith('resolution.')) return Number.isSafeInteger(value) && value > 0 ? null : 'Enter a positive whole number';
  return Number.isFinite(value) && value >= 0 && value <= 1 ? null : 'Enter a value from 0 to 1';
}

export function hasInvalidStationNumber(station, original) {
  return fields.some(([path, , options]) => !options && read(station, path) !== read(original, path)
    && stationNumberError(station, path));
}

export default function StationSettings({ station, onChange }) {
  const [kind, setKind] = useState('');
  const { stationSettings, loading, error, reload } = useDeviceConfig({}, kind);
  const { values, sources, issues } = resolveStationConfig({ ...stationSettings, device: station });
  const labels = { builtin: 'Built-in', fleet: 'Fleet', kind: stationTypes[kind]?.label, device: 'Device' };
  const inputs = values.input?.types ?? (values.input?.type ? [values.input.type] : []);
  const inputPath = values.input?.type ? 'input.type' : 'input.types';

  function preview(path) {
    if (loading) return 'Loading policy…';
    if (error) return 'Preview unavailable';
    const value = read(values, path);
    if (value === undefined) return 'App default';
    const display = Array.isArray(value) ? value.join(', ') || 'None'
      : typeof value === 'boolean' ? (value ? 'On' : 'Off') : value;
    return display + ' · ' + labels[sources[path]];
  }

  function setInputs(types) {
    const cleared = replace(station, ['input', 'type'], undefined);
    onChange(replace(cleared, ['input', 'types'], types));
  }

  return (
    <SectionCard variant="form" title="Station settings">
      <Stack gap="sm">
        <NativeSelect maw="18rem" size="sm" label="Preview station type" data={previewTypes} value={kind}
          onChange={event => setKind(event.currentTarget.value)} />
        <Text size="sm" c="dimmed">
          Overrides apply to every station on this device. Active stations check for changes every 30 seconds.
          Fleet and type limits still apply. Layout and runtime settings may change the result.
          Clear a number to inherit it.
        </Text>
        {error && <Alert color="yellow" title="Fleet settings unavailable">
          <Button size="xs" variant="light" onClick={() => reload()}>Retry preview</Button>
        </Alert>}
        {(stationSettings.issues.length > 0 || issues.length > 0) && (
          <Alert color="yellow" title="Ignored settings">
            {[...stationSettings.issues, ...issues].map(({ layer, path }) => labels[layer] + ' · ' + path).join(', ')}
          </Alert>
        )}
        <SimpleGrid cols={{ base: 1, xs: 2, md: 3 }} spacing="sm">
          {fields.map(([path, label, options]) => {
            const props = { size: 'sm', label, description: preview(path), value: String(read(station, path) ?? '') };
            const update = value => onChange(replace(station, path.split('.'), value));
            if (options) return <NativeSelect key={path} {...props} data={options} onChange={event => {
              const value = event.currentTarget.value;
              update(value === '' ? undefined : options === switches ? value === 'true' : value);
            }} />;
            const pixel = path.startsWith('resolution.');
            return <TextInput key={path} {...props} type="number" min={pixel ? 1 : 0}
              max={pixel ? undefined : 1} step={pixel ? 1 : 'any'} placeholder="Inherit"
              error={stationNumberError(station, path)}
              onChange={event => update(event.currentTarget.value === '' ? undefined : event.currentTarget.valueAsNumber)} />;
          })}
        </SimpleGrid>
        <Checkbox.Group label="Inputs" description={preview(inputPath)} value={inputs} onChange={setInputs}>
          <Group gap="sm" mt="xs">
            {STATION_INPUT_TYPES.map(type => <Checkbox key={type} size="sm" value={type}
              label={type[0].toUpperCase() + type.slice(1)} />)}
          </Group>
        </Checkbox.Group>
        <Group gap="xs">
          <Button size="xs" variant="light" onClick={() => setInputs(undefined)}
            disabled={station?.input?.types === undefined && station?.input?.type === undefined}>Inherit inputs</Button>
          <Button size="xs" variant="subtle" onClick={() => setInputs([])}>Disable all inputs</Button>
        </Group>
      </Stack>
    </SectionCard>
  );
}
