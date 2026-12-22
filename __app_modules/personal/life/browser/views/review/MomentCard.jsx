import { Button, Group, Stack, Text, Textarea } from '@mantine/core';
import { SectionCard } from "../../components/index.js";
import { KEPT_LABELS, sourceOf } from "./reviewText.js";

/**
 * One shown moment: its label, date and source, and the person's ruling.
 * `ruling` holds edits not saved yet; the stored values show otherwise.
 */
export function MomentCard({ material, ruling = null, unavailable = false, readOnly = false, onChange = null }) {
  const kept = ruling?.kept ?? material.kept ?? 'unset';
  const correction = ruling?.correction ?? material.correction ?? '';
  const toggle = (value) => onChange?.({ kept: kept === value ? 'unset' : value, correction });
  return (
    <SectionCard>
      <Stack gap="xs">
        <Text fw={600}>{material.label}</Text>
        <Text size="sm" c="dimmed">{material.ref?.date} · {sourceOf(material.ref)}</Text>
        {unavailable && <Text size="sm" c="dimmed">Source no longer available</Text>}
        {readOnly ? (
          <>
            <Text size="sm">{KEPT_LABELS[kept] ?? KEPT_LABELS.unset}</Text>
            {correction && <Text size="sm">Correction: {correction}</Text>}
          </>
        ) : (
          <>
            <Group gap="xs">
              <Button size="xs" variant={kept === 'yes' ? 'filled' : 'default'} aria-pressed={kept === 'yes'}
                aria-label={`Keep: ${material.label}`} onClick={() => toggle('yes')}>Keep</Button>
              <Button size="xs" variant={kept === 'no' ? 'filled' : 'default'} aria-pressed={kept === 'no'}
                aria-label={`Drop: ${material.label}`} onClick={() => toggle('no')}>Drop</Button>
            </Group>
            <Textarea label="Correction" aria-label={`Correction for ${material.label}`} rows={2}
              description="Your own account, where the record is wrong or incomplete. The record is not changed."
              value={correction} onChange={(event) => onChange?.({ kept, correction: event.currentTarget.value })} />
          </>
        )}
      </Stack>
    </SectionCard>
  );
}
