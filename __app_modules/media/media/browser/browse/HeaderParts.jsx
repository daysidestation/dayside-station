// Small pieces the info view and the Browse header share (2026-11-27): the
// links to what an item is in and who made it (one tap to a page) and a summary
// clamped to a few lines with More / Less.
import React, { useLayoutEffect, useRef, useState } from 'react';
import { Avatar, Button, Group, Text } from '@mantine/core';
import { PlainButton } from "../shared/PlainButton.jsx";
import mediaLog from "../logging/mediaLog.js";

/**
 * A linked chip naming the parent: its image, its role ("Author", "Show") and
 * its name. A link in the plain sense: Enter/Space or a click opens it.
 */
export function ParentChip({ parent, onOpen, testId = 'parent-chip', onPrefetch = null }) {
  if (!parent) return null;
  return (
    <PlainButton
      className="media-parent-chip"
      data-testid={testId}
      aria-label={parent.role ? `${parent.role}: ${parent.title}` : parent.title}
      onClick={onOpen}
      onPointerEnter={onPrefetch ?? undefined}
      onFocus={onPrefetch ?? undefined}
    >
      <Group gap="xs" wrap="nowrap">
        <Avatar src={parent.thumbnail} alt="" size={32} radius="xl">{parent.title.charAt(0)}</Avatar>
        <span className="media-parent-chip__text">
          {parent.role && <Text component="span" size="xs" c="dimmed" className="media-parent-chip__role">{parent.role}</Text>}
          <Text component="span" size="sm" fw={600} className="media-parent-chip__name">{parent.title}</Text>
        </span>
      </Group>
    </PlainButton>
  );
}

/**
 * What an item is in, as chips, and who made it, as a line: "Artist: Ada Quill & Mara
 * Fenwick". A maker with a page is a link in the line. Both wrap; neither is shown empty.
 */
export function GoToLinks({ links = [], person = null, onOpen, onPrefetch = null, testId }) {
  return (
    <>
      {links.length > 0 && (
        <Group gap="xs" className="media-go-to">
          {links.map((link, index) => (
            <ParentChip key={link.contentId} parent={link} testId={`${testId}-parent${index ? `-${index + 1}` : ''}`}
              onOpen={() => onOpen(link)} onPrefetch={onPrefetch ? () => onPrefetch(link) : null} />
          ))}
        </Group>
      )}
      {person && (
        <Text size="sm" className="media-person-line" data-testid={`${testId}-person`}>
          {person.label && <Text component="span" inherit c="dimmed">{person.label}: </Text>}
          {person.names.map(({ name, contentId }, index) => (
            <React.Fragment key={name}>
              {index > 0 && ' & '}
              {contentId
                ? <PlainButton className="media-person-link" onClick={() => onOpen({ contentId, title: name })}>{name}</PlainButton>
                : name}
            </React.Fragment>
          ))}
        </Text>
      )}
    </>
  );
}

/**
 * The summary, clamped to `lines`; More shows the rest in place and Less
 * folds it again. More appears only when the text actually overflows.
 */
export function ClampedSummary({ text, lines = 3, testId = 'summary', contentId = null }) {
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    // jsdom has no layout: a long text is treated as overflowing there.
    const measured = el.scrollHeight > 0 || el.clientHeight > 0;
    setOverflows(measured ? el.scrollHeight > el.clientHeight + 1 : String(text).length > 240);
  }, [text, open, lines]);
  if (!text) return null;
  return (
    <div className="media-summary" data-testid={testId}>
      <Text ref={ref} c="dimmed" lineClamp={open ? undefined : lines} data-open={open || undefined}>{text}</Text>
      {(overflows || open) && (
        <Button variant="subtle" size="compact-sm" data-testid={`${testId}-more`} aria-expanded={open}
          onClick={() => {
            const next = !open;
            setOpen(next);
            if (next) mediaLog.browseSummaryExpanded({ contentId, surface: testId });
          }}>
          {open ? 'Show less' : 'Show more'}
        </Button>
      )}
    </div>
  );
}
