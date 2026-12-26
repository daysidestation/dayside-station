import React from 'react';
import { Select, Stack, TagsInput, Text } from '@mantine/core';

export const ratings = [
  { value: 'G', label: 'G, TV-Y, TV-G' },
  { value: 'PG', label: 'PG, TV-Y7, TV-PG' },
  { value: 'PG-13', label: 'PG-13, TV-14' },
  { value: 'R', label: 'R, TV-MA' },
  { value: 'NC-17', label: 'NC-17' },
];
export const sameRating = { 'TV-Y': 'G', 'TV-G': 'G', 'TV-Y7': 'PG', 'TV-PG': 'PG', 'TV-14': 'PG-13', 'TV-MA': 'R' };
export const lists = [
  ['blockLabels', 'Always hide items tagged', 'A photo or video with one of these tags never appears, whatever else a person may see.'],
  ['labels', 'Show only items tagged', 'Anything without one of these tags is hidden.'],
  ['libraries', 'Show only these libraries', 'Library IDs from the media server.'],
  ['people', 'Show only photos of', 'Names as they appear in the photo library.'],
  ['items', 'Always allow these items', 'Exceptions to the rating and library limits, by content ID. With no other limit set, everything else is hidden.'],
];

/** The limits in words, for summaries and reviews. */
export function describeContent(content) {
  if (!content) return ['No limit'];
  return [
    ...(content.unrestricted ? ['Lifts limits from parent roles'] : []),
    ...(content.maxRating ? [`Rated ${ratings.find(row => row.value === (sameRating[content.maxRating] ?? content.maxRating)).label} or below; unrated items are hidden`] : []),
    ...lists.filter(([key]) => content[key]).map(([key, label]) => `${label}: ${content[key].join(', ') || 'none'}`),
  ];
}

/** Edit what a role's holders may see. An empty form places no limit. */
export default function ContentLimits({ content, onChange }) {
  const set = (key, value) => {
    const { unrestricted: _lifted, ...next } = { ...content, [key]: value };
    if (key === 'blockLabels' && content?.unrestricted) next.unrestricted = true;
    if (!value?.length) delete next[key];
    onChange(Object.keys(next).length ? next : undefined);
  };
  return <Stack gap="xs">
    <Text fw={600}>Content limits</Text>
    <Text size="sm" c="dimmed">Optional. Permissions decide which apps a person can use. These limits decide which movies, shows and photos those apps show them.</Text>
    <Select label="Highest rating" data={ratings} value={sameRating[content?.maxRating] ?? content?.maxRating ?? null} clearable placeholder="Any rating"
      onChange={value => set('maxRating', value)} />
    {lists.map(([key, label, description]) => <TagsInput key={key} label={label} description={description}
      value={content?.[key] ?? []} onChange={value => set(key, value)} />)}
  </Stack>;
}
