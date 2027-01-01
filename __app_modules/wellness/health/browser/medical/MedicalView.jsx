import { ListShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { createContext, useContext, useState } from 'react';
import { Autocomplete, Button, Group, NumberInput, Stack, TextInput } from '@mantine/core';
import { SubmitButton, Sheet, LoadingState, ErrorState, EmptyState, StateMessage, useRetryRegion, useSheetSubmission } from '@/lib/ui';
import { useKeyedSubmission } from '@/lib/ui/useKeyedSubmission.js';
import { invalidateApiResources, useApiResource } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
import { unavailableError } from "../healthResources.js";
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import { createAppLogger } from "../../../../../frontend/src/lib/ui/createAppLogger.js";
import { localTodayISO } from "../today/mealBuckets.js";
import { MEDICAL_METRICS } from "../../portable/contracts/health/medicalMetrics.mjs";
import { isISODate } from "../../portable/contracts/health/isoDate.mjs";

const logger = createAppLogger('health').child('medical');

const medicalPath = 'api/v1/health/medical';
const METRIC_SUGGESTIONS = Object.entries(MEDICAL_METRICS)
  .flatMap(([key, metric]) => [key, metric.label]);
const METRIC_KEYS_BY_INPUT = new Map(Object.entries(MEDICAL_METRICS)
  .flatMap(([key, metric]) => [[key.toLowerCase(), key], [metric.label.toLowerCase(), key]]));
const canonicalMetric = (value) => {
  const input = value.trim();
  return METRIC_KEYS_BY_INPUT.get(input.toLowerCase()) || input;
};
const labelFor = (metric) => Object.hasOwn(MEDICAL_METRICS, metric) ? MEDICAL_METRICS[metric].label : metric;
const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value);
const formatValue = (r) => (r?.value2 != null ? `${r.value}/${r.value2}` : r?.value ?? '—');
const readingDescription = (metric, reading) => {
  const unit = reading.unit ? ` ${reading.unit}` : '';
  return `${labelFor(metric)} on ${reading.date}, ${formatValue(reading)}${unit}`;
};
const emptyForm = () => ({ metric: '', value: '', value2: '', unit: '', date: localTodayISO(), note: '' });

/** Grouped medical readings (BP, labs, vitals) — manual entry, no interpretation. */
const MedicalContext = createContext(null);

export function useMedicalReadings() {
  return useContext(MedicalContext);
}

export function MedicalTilesProvider({ enabled, children }) {
  const med = useApiResource(medicalPath, { enabled, label: 'medical', logger, dedupe: false });
  const [open, setOpen] = useState(false);
  const [removeError, setRemoveError] = useState(null);
  const { pending: removing, run: runRemoval } = useKeyedSubmission();

  const openAdd = () => { setRemoveError(null); setOpen(true); };

  const remove = (id, metric, description, focus) => {
    if (removing.has(id) || !window.confirm(`Delete ${description}?`)) return;
    focus();
    setRemoveError(null);
    return runRemoval(id, async () => {
      try {
        await DaysideAPI(`${medicalPath}/${id}`, {}, 'DELETE');
        logger.info('reading.removed', { id, metric });
        invalidateApiResources(path => path === medicalPath);
      } catch (err) {
        logger.error('reading.remove.failed', { id, error: err?.message });
        setRemoveError(err);
      }
    });
  };

  return (
    <MedicalContext.Provider value={{ med, open, openAdd, remove, removing, removeError, setRemoveError }}>
      {children}
      {open && <MedicalReadingSheet onClose={() => setOpen(false)} />}
    </MedicalContext.Provider>
  );
}

export function MedicalView({ metrics: filter, title = 'Medical readings' }) {
  const shared = useMedicalReadings();
  const list = <MedicalList filter={filter} title={title} />;
  return shared ? list : <MedicalTilesProvider enabled>{list}</MedicalTilesProvider>;
}

function MedicalList({ filter, title }) {
  const { med, open, openAdd, remove, removing, removeError, setRemoveError } = useMedicalReadings();
  const { regionProps, focus, retry } = useRetryRegion(med.reload, med.loading);
  const groups = med.data?.metrics || [];
  const metrics = filter ? groups.filter(group => filter.includes(group.metric)) : groups;

  return (
    <section className="health-medical" aria-label={title} {...regionProps}>
      {metrics.length ? <Group justify="space-between">
        <h2>{title}</h2>
        <Button onClick={openAdd}>Add reading</Button>
      </Group> : null}

      {med.loading ? <LoadingState componentId="MedicalList" regionId="list"
        placeholder={MedicalListListShape} label="medical readings" /> : null}
      {unavailableError(med) ? <ErrorState error={med.error} onRetry={retry} label="Medical readings" /> : null}
      {!open && removeError ? (
        <StateMessage state="error" role="alert" title="Reading could not be deleted" detail={removeError.message || 'Unknown error'}>
          <Button density="compact" variant="secondary" onClick={() => { setRemoveError(null); retry(); }}>Refresh readings</Button>
        </StateMessage>
      ) : null}
      {!med.loading && !unavailableError(med) && !metrics.length ? (
        <EmptyState title={filter ? 'No matching medical readings' : 'No medical readings yet'}
          hint="Add a blood pressure, glucose, or lab reading to start tracking."
          action={{ label: 'Add reading', onClick: openAdd }} />
      ) : null}
      {!med.loading && !unavailableError(med) ? metrics.map((group) => (
        <section key={group.metric} className="health-medical__group">
          <h3>{labelFor(group.metric)}</h3>
          <Stack gap={4} mt="sm">
            {group.readings.map((r) => {
              const description = readingDescription(group.metric, { ...r, unit: r.unit ?? group.unit });
              const latest = r.id === group.latest?.id;
              return (
                <div key={r.id} className="health-medical__row">
                  <div>
                    <div className="health-medical__date">
                      {latest && <strong>Latest</strong>} <time dateTime={r.date}>{r.date}</time>
                    </div>
                    <div className="health-medical__value">{formatValue(r)} {r.unit ?? group.unit}</div>
                    {r.note && <div className="health-medical__note">{r.note}</div>}
                  </div>
                  <Button
                    variant="subtle"
                    color="red"
                    aria-label={`Delete ${description}`}
                    disabled={removing.has(r.id)}
                    onClick={() => remove(r.id, group.metric, description, focus)}
                  >Delete</Button>
                </div>
              );
            })}
          </Stack>
        </section>
      )) : null}

    </section>
  );
}

function MedicalReadingSheet({ onClose }) {
  const [form, setForm] = useState(emptyForm);
  const { submit, saving, failure } = useSheetSubmission(onClose, error => {
    logger.error('reading.add.failed', { error: error?.message });
  });
  const metric = canonicalMetric(form.metric);
  const paired = MEDICAL_METRICS[metric]?.paired === true;
  const isBp = metric === 'bp';
  const valid = Boolean(metric) && isFiniteNumber(form.value) && Boolean(form.unit.trim())
    && (!paired || isFiniteNumber(form.value2)) && isISODate(form.date);

  const save = async () => {
    const body = {
      metric,
      value: Number(form.value),
      value2: paired ? Number(form.value2) : null,
      unit: form.unit,
      date: form.date,
      note: form.note,
    };
    await DaysideAPI(medicalPath, body, 'POST');
    logger.info('reading.added', { metric });
    invalidateApiResources(path => path === medicalPath);
  };

  return (
    <Sheet open onClose={onClose} title="Add reading">
      <Stack component="form" className="health-number-form" gap="sm" onSubmit={event => submit(event, save, valid)} aria-label="Add reading">
        {failure && <StateMessage state="error" role="alert" title="Could not save reading" detail={failure.message} />}
        <Autocomplete label="Metric" placeholder="e.g. Blood Pressure or Glucose"
          data={METRIC_SUGGESTIONS} value={form.metric} disabled={saving}
          onChange={(v) => setForm(previous => ({
            ...previous,
            metric: v,
            unit: MEDICAL_METRICS[canonicalMetric(v)]?.units[0]
              || (MEDICAL_METRICS[canonicalMetric(previous.metric)] ? '' : previous.unit),
          }))} />
        <div className="health-medical__values">
          <NumberInput hideControls label={isBp ? 'Systolic' : 'Value'} value={form.value} disabled={saving}
            onChange={(v) => setForm({ ...form, value: v })} />
          {paired ? (
            <NumberInput hideControls label={isBp ? 'Diastolic' : 'Second value'} withAsterisk value={form.value2} disabled={saving}
              onChange={(v) => setForm({ ...form, value2: v })} />
          ) : null}
          <TextInput label="Unit" placeholder="e.g. mg/dL" value={form.unit} disabled={saving}
            onChange={(e) => setForm({ ...form, unit: e.currentTarget.value })} />
        </div>
        <TextInput type="date" label="Date" withAsterisk required value={form.date} disabled={saving}
          onChange={(e) => setForm({ ...form, date: e.currentTarget.value })} />
        <TextInput label="Note" placeholder="optional" value={form.note} disabled={saving}
          onChange={(e) => setForm({ ...form, note: e.currentTarget.value })} />
        <SubmitButton density="compact" disabled={!valid} pending={saving} aria-label="Save reading">
          {saving ? 'Saving reading…' : 'Save reading'}
        </SubmitButton>
      </Stack>
    </Sheet>
  );
}
export default MedicalView;

function MedicalListListShape() {
  return <ListShape count={4} trailing className="health-medical__group" itemClass="health-medical__row" />;
}
