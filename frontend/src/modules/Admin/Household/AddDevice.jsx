import { useState } from 'react';
import { Alert, Button, Group, Select, Stack, TextInput } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import { FormDialog } from '@/lib/ui/FormDialog.jsx';
import { DaysideAPI } from '../../../lib/api.mjs';
import { DEVICE_TYPES } from '../utils/constants.js';

const EMPTY = { id: '', type: 'shield-tv' };

/** Adds one device to the household's list by hand. `onAdded` runs once Station has saved it. */
export function AddDevice({ opened, onClose, onAdded }) {
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const change = (field, value) => {
    setForm(previous => ({ ...previous, [field]: value }));
    setErrors(previous => ({ ...previous, [field]: undefined }));
  };
  const close = () => {
    if (saving) return;
    setErrors({});
    onClose();
  };
  const submit = async event => {
    event.preventDefault();
    if (saving) return;
    if (!form.id.trim()) { setErrors({ id: 'Device ID is required' }); return; }
    setSaving(true);
    try {
      await DaysideAPI('/api/v1/admin/household/devices', { id: form.id.trim(), type: form.type }, 'POST');
      setForm(EMPTY);
      setErrors({});
      onAdded();
      onClose();
    } catch (err) {
      setErrors({ submit: err.message || 'Could not add device. Try again.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog opened={opened} onClose={close} title="Add a device">
      <Stack component="form" gap="md" onSubmit={submit}>
        <TextInput label="Device ID" placeholder="living-room-shield" required disabled={saving} value={form.id}
          onChange={event => change('id', event.currentTarget.value)} error={errors.id} />
        <Select label="Type" disabled={saving} data={DEVICE_TYPES} value={form.type} onChange={value => change('type', value)} />
        {errors.submit && <Alert role="alert" color="red" icon={<IconAlertCircle size={16} />}>{errors.submit}</Alert>}
        <Group justify="flex-end">
          <Button type="button" variant="default" disabled={saving} onClick={close}>Cancel</Button>
          <Button type="submit" loading={saving}>Add device</Button>
        </Group>
      </Stack>
    </FormDialog>
  );
}
