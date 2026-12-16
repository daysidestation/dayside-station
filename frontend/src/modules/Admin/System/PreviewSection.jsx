import React, { useState } from 'react';
import { Collapse, Text, UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { PLATFORM_LABELS, SKIP_REASONS, entityId } from './haBridgeModel.js';

function summary(entities, skipped) {
  if (!entities.length && !skipped.length) return 'Nothing yet';
  const parts = [`${entities.length} ${entities.length === 1 ? 'entity' : 'entities'}`];
  if (skipped.length) parts.push(`${skipped.length} skipped`);
  return parts.join(' · ');
}

function EntityRow({ entity }) {
  return (
    <div className="ha-bridge__row" title={entity.uniqueId}>
      <div className="col-kind">
        <Text size="xs" c="dimmed">{PLATFORM_LABELS[entity.platform] ?? entity.platform}</Text>
      </div>
      <div className="col-subject">
        <Text size="sm" truncate>{entity.name}</Text>
      </div>
      <div className="col-name">
        <Text size="xs" c="dimmed" ff="monospace" truncate>{entityId(entity.platform, entity.name)}</Text>
      </div>
    </div>
  );
}

/** A skipped entry, named from what is on the page now; its id only on hover. */
function SkippedRow({ skip, name }) {
  return (
    <div
      className="ha-bridge__row ha-bridge__row--off"
      title={skip.uniqueId}
      data-testid={`preview-skipped-${skip.uniqueId}`}
    >
      <div className="col-kind">
        <Text size="xs" c="dimmed">Skipped</Text>
      </div>
      <div className="col-subject">
        <Text size="sm" truncate>{name ?? 'An entry no longer listed'}</Text>
      </div>
      <div className="col-name">
        <Text size="xs" c="yellow" truncate>{SKIP_REASONS[skip.reason] ?? skip.reason}</Text>
      </div>
    </div>
  );
}

/** The manifest Home Assistant would read now: secondary, so folded away. */
export default function PreviewSection({ preview, nameOf }) {
  const [open, setOpen] = useState(false);
  const entities = preview?.entities ?? [];
  const skipped = preview?.skipped ?? [];
  const Chevron = open ? IconChevronDown : IconChevronRight;
  return (
    <section aria-label="What Home Assistant sees">
      <UnstyledButton
        className="ha-bridge__section-title ha-bridge__disclosure"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
      >
        <Chevron size={14} aria-hidden="true" />
        <Text size="sm" fw={600}>What Home Assistant sees</Text>
        <Text size="xs" c="dimmed">{summary(entities, skipped)}</Text>
      </UnstyledButton>
      {!entities.length && !skipped.length && (
        <Text size="xs" c="dimmed" px={8}>Home Assistant sees nothing yet. Turn on a gate or a trigger above.</Text>
      )}
      <Collapse in={open}>
        <div className="ha-bridge__table">
          {entities.map(entity => (
            <EntityRow key={`${entity.platform}:${entity.uniqueId}`} entity={entity} />
          ))}
          {skipped.map(skip => (
            <SkippedRow key={`skip:${skip.uniqueId}`} skip={skip} name={nameOf(skip.uniqueId)} />
          ))}
        </div>
      </Collapse>
    </section>
  );
}
