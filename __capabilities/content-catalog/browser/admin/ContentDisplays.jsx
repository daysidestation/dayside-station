import { Skeleton } from '#frontend/lib/ui/Skeleton.jsx';
// ContentDisplays.jsx — display-mode cards for a row's committed content value
// (resolved card, unresolved warning, resolving spinner, empty placeholder).
import React, { useState } from 'react';
import { useDisplayClock } from '../../../../frontend/src/lib/hooks/useDisplayClock.js';
import { Text, Group, Avatar, Badge, Box, ActionIcon } from '@mantine/core';
import {
  IconChevronRight, IconAlertTriangle, IconCheck, IconPhoto, IconPlayerPlay,
  IconSearch, IconList,
} from '@tabler/icons-react';
import { ShimmerAvatar } from "./ShimmerAvatar.jsx";
import SourceGlyph from "./SourceGlyph.jsx";
import { useAppParamDisplay } from "./appParamDisplay.js";
import {
  isContainerItem, normalizeListSource, SOURCE_COLORS, getTypeIcon, TYPE_LABELS, parseSource,
} from "./contentDisplaysUtils.jsx";

// Color palette for seeded avatars (Mantine color names)
const AVATAR_COLORS = [
  'red', 'pink', 'grape', 'violet', 'indigo', 'blue', 'cyan', 'teal',
  'green', 'lime', 'yellow', 'orange'
];

/**
 * Generate a consistent color from a string (seeded by hash)
 * @param {string} str - String to hash
 * @returns {string} Mantine color name
 */
function getSeededColor(str) {
  if (!str) return 'gray';
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i);
    hash = hash & hash; // Convert to 32bit integer
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

/**
 * Types that should get seeded colored avatars when no thumbnail
 */
const SEEDED_COLOR_TYPES = ['query', 'watchlist', 'program', 'menu'];

/**
 * Get avatar content (an icon, never a letter) based on item type and source
 */
function getAvatarContent(item) {
  const type = item.type;
  // Return icon for specific types, otherwise first letter
  if (type === 'query') return <IconSearch size={18} />;
  if (type === 'watchlist') return <IconList size={18} />;
  if (type === 'program') return <IconPlayerPlay size={18} />;
  if (type === 'menu') return <IconList size={18} />;
  return <SourceGlyph input={item.value || item.id} source={item.source} size={18} />;
}

// Build subtitle showing type • parent
function buildSubtitle(item) {
  const parts = [];
  const typeLabel = TYPE_LABELS[item.type];

  // For items with explicit number metadata (e.g., singalong:hymn/97 → "Hymn: 97")
  if (item.number != null) {
    const label = typeLabel || TYPE_LABELS[item.source] || (item.source ? item.source.charAt(0).toUpperCase() + item.source.slice(1) : null);
    if (label) {
      parts.push(`${label}: ${item.number}`);
      return parts.join(' • ');
    }
  }

  // For numbered collection items (e.g., hymn:308, primary:5), show "Hymn: 308"
  // Generic: any source with a numeric localId and no parent hierarchy
  const localIdPart = item.value?.split(':')[1]?.trim();
  const isNumberedCollection = localIdPart && /^\d+$/.test(localIdPart) && !item.parent && !item.library && !item.grandparent;
  if (isNumberedCollection) {
    const label = TYPE_LABELS[item.type] || TYPE_LABELS[item.source] || (item.source ? item.source.charAt(0).toUpperCase() + item.source.slice(1) : null);
    if (label) {
      parts.push(`${label}: ${localIdPart}`);
      return parts.join(' • ');
    }
  }

  const usedLibraryAsType = !typeLabel && item.library;
  const itemIndex = item.itemIndex ?? item.metadata?.itemIndex;
  if (typeLabel && itemIndex != null) parts.push(`${typeLabel} ${itemIndex}`);
  else if (typeLabel) parts.push(typeLabel);
  else if (item.library) parts.push(item.library);

  // Parent info
  if (item.parent) parts.push(item.parent);
  else if (item.grandparent) parts.push(item.grandparent);
  else if (item.library && !usedLibraryAsType) parts.push(item.library);

  return parts.join(' • ');
}

// Shared content item display - used in both table rows and combobox options
function ContentItemDisplay({
  item, isHighlighted: _isHighlighted, isCurrent, showChevron, onChevronClick, compact = false, mark = null,
}) {
  const sourceColor = SOURCE_COLORS[item.source] || SOURCE_COLORS.default;
  const isContainer = isContainerItem(item);
  const subtitle = buildSubtitle(item);
  const size = compact ? 28 : 36;

  // Get seeded color for types that should have colored avatars
  const avatarColor = SEEDED_COLOR_TYPES.includes(item.type) ? getSeededColor(item.title) : undefined;

  return (
    <Group gap={6} wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
      <ShimmerAvatar src={item.thumbnail} size={size} radius="sm" color={avatarColor}>
        {getAvatarContent(item)}
      </ShimmerAvatar>
      <Box style={{ flex: 1, minWidth: 0 }}>
        <Group gap={4} wrap="nowrap">
          <Text size="xs" truncate className="content-title" fw={isCurrent ? 600 : undefined} style={{ minWidth: 0 }}>
            {item.title}
          </Text>
          {isCurrent && (
            <IconCheck size={12} style={{ flexShrink: 0, opacity: 0.7 }} />
          )}
          {mark}
          {item.itemCount != null && item.itemCount > 0 && (
            <Badge size="xs" variant="light" color="gray" style={{ flexShrink: 0 }}>
              {item.itemCount}
            </Badge>
          )}
          <Box style={{ flex: 1 }} />
          {item.source && (
            <Badge size="xs" variant="light" color={sourceColor} style={{ flexShrink: 0 }}>
              {item.source.toUpperCase()}
            </Badge>
          )}
        </Group>
        <Group gap={4} wrap="nowrap" className="content-subtitle">
          {getTypeIcon(item.type)}
          <Text size="xs" c="dimmed" truncate>
            {subtitle}
          </Text>
        </Group>
      </Box>
      {showChevron && isContainer && (
        <ActionIcon
          size="xs"
          variant="subtle"
          color="gray"
          onClick={(e) => {
            e.stopPropagation();
            onChevronClick?.();
          }}
          title="Browse contents"
        >
          <IconChevronRight size={14} />
        </ActionIcon>
      )}
    </Group>
  );
}

// Loading display with countup timer — shows user's intent while resolving
export function ResolvingDisplay({ value, onClick }) {
  const [startedAt] = useState(Date.now);
  const now = useDisplayClock();
  const elapsed = Math.floor((now - startedAt) / 1000);
  return (
    <div onClick={onClick} className="content-display" style={{ cursor: 'pointer' }}>
      <Group gap={6} wrap="nowrap" style={{ flex: 1 }}>
        <Avatar size={28} radius="sm" color="dark">
          <Skeleton height="100%" />
        </Avatar>
        <Box style={{ flex: 1, minWidth: 0 }}>
          <Text size="xs" truncate fw={500} c="dimmed">{value}</Text>
          <Text size="xs" c="dimmed" fs="italic">Resolving...{elapsed > 0 ? ` ${elapsed}s` : ''}</Text>
        </Box>
      </Group>
    </div>
  );
}

// Shimmer skeleton matching resolved ContentItemDisplay layout (compact)
function ContentDisplayShimmer({ onClick }) {
  return (
    <div onClick={onClick} className="content-display" style={{ cursor: 'pointer' }}>
      <Group gap={6} wrap="nowrap" style={{ flex: 1 }}>
        <div className="avatar-shimmer" style={{ width: 28, height: 28, minWidth: 28 }} />
        <Box style={{ flex: 1, minWidth: 0 }}>
          <Group gap={4} wrap="nowrap">
            <div className="text-shimmer" style={{ height: 12, width: '45%' }} />
            <Box style={{ flex: 1 }} />
            <div className="text-shimmer" style={{ height: 14, width: 40 }} />
          </Group>
          <Group gap={4} wrap="nowrap" mt={4}>
            <div className="text-shimmer" style={{ height: 10, width: 14 }} />
            <div className="text-shimmer" style={{ height: 10, width: '55%' }} />
          </Group>
        </Box>
      </Group>
    </div>
  );
}

// Compact display for current content value - reuses ContentItemDisplay
export function ContentDisplay({ item, onClick, loading, muted = false, mark = null }) {
  if (loading) {
    return <ContentDisplayShimmer onClick={onClick} />;
  }

  if (!item) return null;

  const className = muted ? 'content-display content-value--muted' : 'content-display';
  return (
    <div onClick={onClick} className={className} style={{ cursor: 'pointer' }}>
      <ContentItemDisplay item={item} showChevron={false} compact mark={mark} />
    </div>
  );
}

/** "Not found", or "Not found: <the last title known for it>". */
function notFoundText(knownTitle) {
  return knownTitle ? `Not found: ${knownTitle}` : 'Not found';
}

/**
 * Content its source no longer has (or that never resolved): the source's
 * glyph and "Not found", with the last known title when there is one. The
 * content id is never shown on the card; it follows the plain sentence in
 * the tooltip, for whoever needs to trace it.
 */
export function UnresolvedContentDisplay({ item, onClick, mark, knownTitle }) {
  const source = normalizeListSource(parseSource(item.value));
  return (
    <div
      onClick={onClick}
      className="content-display content-display--unresolved"
      title={`This could not be found. ${item.value}`}
      style={{ cursor: 'pointer' }}
    >
      <Group gap={6} wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
        <Avatar size={28} radius="sm" color="yellow">
          <SourceGlyph input={item.value} source={source} size={18} />
        </Avatar>
        <Box style={{ flex: 1, minWidth: 0 }}>
          <Group gap={4} wrap="nowrap">
            <Text size="xs" truncate fw={500} c="yellow" className="content-title" style={{ minWidth: 0 }}>
              {notFoundText(knownTitle)}
            </Text>
            {mark}
          </Group>
          <Group gap={4} wrap="nowrap" className="content-subtitle">
            <IconAlertTriangle size={12} color="var(--mantine-color-yellow-6)" />
            <Text size="xs" c="dimmed" truncate>Choose it again or pick another</Text>
          </Group>
        </Box>
      </Group>
    </div>
  );
}

/** The source's name for the sentence, from the item or its value's prefix. */
function sourceLabel(item) {
  const source = item.source || item.value?.match(/^([a-z][a-z0-9-]*):/i)?.[1];
  if (!source) return 'its source';
  return source.charAt(0).toUpperCase() + source.slice(1);
}

/**
 * Content whose source could not be reached just now (a failed or timed-out
 * read, not a "no such item"): neutral, with no instruction, since nothing is
 * known to be wrong with the choice. The id is only in the tooltip.
 */
export function UnreachableContentDisplay({ item, onClick, mark }) {
  const source = normalizeListSource(parseSource(item.value));
  const sentence = `Can't reach ${sourceLabel(item)} right now`;
  return (
    <div
      onClick={onClick}
      className="content-display content-display--unreachable"
      title={`${sentence}. ${item.value}`}
      style={{ cursor: 'pointer' }}
    >
      <Group gap={6} wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
        <Avatar size={28} radius="sm" color="gray">
          <SourceGlyph input={item.value} source={source} size={18} />
        </Avatar>
        <Group gap={4} wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
          <Text size="xs" truncate c="dimmed" className="content-title" style={{ minWidth: 0 }}>
            {sentence}
          </Text>
          {mark}
        </Group>
      </Group>
    </div>
  );
}

/**
 * An app input with a parameter, shown as the option it names: its picture
 * and label, with the app as the secondary line. While the options load the
 * app's name shows with a shimmer; an unmatched value reads "Not found".
 */
function AppParamValueDisplay({ display, onClick, muted, mark }) {
  if (display.phase === 'found' || display.phase === 'label') {
    const item = {
      title: display.title,
      thumbnail: display.thumbnail,
      source: 'app',
      type: display.phase === 'label' ? 'app' : null,
      library: display.appLabel,
    };
    return <ContentDisplay item={item} onClick={onClick} muted={muted} mark={mark} />;
  }

  const className = muted ? 'content-display content-value--muted' : 'content-display';
  const loading = display.phase === 'loading';
  return (
    <div onClick={onClick} className={className} style={{ cursor: 'pointer' }}>
      <Group gap={6} wrap="nowrap" style={{ flex: 1 }}>
        {loading
          ? <div className="avatar-shimmer" style={{ width: 28, height: 28, minWidth: 28 }} />
          : <ShimmerAvatar src={display.thumbnail} size={28} radius="sm"><IconPhoto size={16} /></ShimmerAvatar>}
        <Box style={{ flex: 1, minWidth: 0 }}>
          <Group gap={4} wrap="nowrap">
            <Text size="xs" truncate c={loading ? undefined : 'dimmed'}>
              {loading ? display.appLabel : 'Not found'}
            </Text>
            {mark}
          </Group>
          {loading
            ? <div className="text-shimmer" style={{ height: 10, width: '55%', marginTop: 4 }} />
            : <Text size="xs" c="dimmed" truncate>{display.appLabel}</Text>}
        </Box>
      </Group>
    </div>
  );
}

/**
 * Display-mode card for a row's committed content value: resolving spinner,
 * unresolved warning, resolved card, or empty placeholder. Passed to the
 * unified ContentCombobox as `renderValue` — clicking any card enters edit
 * mode via onStartEdit.
 *
 * Optional, for date-column cells: `muted` renders a value the row filled
 * itself at reduced emphasis, `mark` is a small node shown after the title,
 * and `emptyLabel` replaces the empty placeholder's text.
 */
export function ContentValueCard({
  value,
  contentInfoMap,
  contentInfo = contentInfoMap?.get(value),
  onStartEdit,
  muted = false,
  mark = null,
  emptyLabel = 'Click to select content...',
  knownTitle = null,
}) {
  const paramDisplay = useAppParamDisplay(value);
  if (paramDisplay) {
    return <AppParamValueDisplay display={paramDisplay} onClick={onStartEdit} muted={muted} mark={mark} />;
  }

  // Loading state - show user's input text with a spinner and countup so intent is visible
  if (value && contentInfo === undefined) {
    return <ResolvingDisplay value={value} onClick={onStartEdit} />;
  }

  if (contentInfo) {
    if (contentInfo.unreachable) {
      return <UnreachableContentDisplay item={contentInfo} onClick={onStartEdit} mark={mark} />;
    }
    if (contentInfo.unresolved) {
      return (
        <UnresolvedContentDisplay item={contentInfo} onClick={onStartEdit} mark={mark} knownTitle={knownTitle} />
      );
    }
    return <ContentDisplay item={contentInfo} onClick={onStartEdit} muted={muted} mark={mark} />;
  }

  // No value - show placeholder with avatar footprint
  if (!value) {
    return (
      <Group gap={6} wrap="nowrap" onClick={onStartEdit} className="content-display">
        <Avatar size={28} radius="sm" color="dark">
          <IconPhoto size={16} />
        </Avatar>
        <Text size="xs" c="dimmed">{emptyLabel}</Text>
      </Group>
    );
  }

  // Fallback - raw value (shouldn't normally reach here)
  return (
    <Text size="xs" c="dimmed" onClick={onStartEdit} className="content-display">
      {value}
    </Text>
  );
}

/**
 * Shape a picked combobox item (search result, browse item, or app entry)
 * into the contentInfoMap entry format so the row card renders instantly
 * without waiting for ListsFolder's metadata refetch.
 */
// eslint-disable-next-line react-refresh/only-export-components -- list editors share this display projection
export function contentInfoFromPick(value, item) {
  return {
    value,
    title: item.title,
    source: item.source || value.split(':')[0],
    type: item.type || item.metadata?.type || null,
    thumbnail: item.thumbnail || null,
    grandparent: item.grandparent ?? item.metadata?.grandparentTitle,
    parent: item.parent ?? item.metadata?.parentTitle,
    library: item.library ?? item.metadata?.librarySectionTitle,
    itemCount: item.itemCount ?? item.metadata?.childCount ?? item.metadata?.leafCount ?? null,
    itemIndex: item.itemIndex ?? item.metadata?.itemIndex ?? null,
    number: item.number ?? item.metadata?.number ?? null,
    unresolved: false,
  };
}
