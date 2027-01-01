import { LoadingState } from '../../../lib/ui/states.jsx';
import { FormShape } from '../../../lib/ui/LoadingLayouts.jsx';
import React, { useEffect, useState } from 'react';
import { Stack, Select, Text, Group } from '@mantine/core';
import { SectionCard } from '../../../lib/ui/cards.jsx';
import { StateMessage } from '../../../lib/ui/states.jsx';
import ConfigFormWrapper from '../shared/ConfigFormWrapper.jsx';
import { configPath } from '../utils/adminConfigPaths.js';
import { DaysideAPI } from '../../../lib/api.mjs';

/**
 * The household's edition of each canon text, per volume (spec 2026-12-15): which edition a screen
 * shows, and what a phone shows until its person picks another. Saved as `{<collection>: {<volume>:
 * <edition>}}` in household/media/text-editions.yml. The collections, volumes and editions are what
 * home's text library answers; nothing here names a text.
 */
async function canonVolumes() {
  const catalog = await DaysideAPI('api/v1/queue/catalog/text-collections?profile=audio-only');
  const out = [];
  for (const root of catalog?.items ?? []) {
    const collection = String(root.id || '').replace(/^text:/, '');
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(collection)) continue;
    const level = await DaysideAPI(`api/v1/text/browse/${collection}`).catch(() => null);
    for (const row of level?.items ?? []) {
      if (row.kind !== 'collection') continue;
      const volume = await DaysideAPI(`api/v1/text/browse/${String(row.id).replace(/^text:/, '')}`).catch(() => null);
      if (!volume?.editions || volume.editions.length < 2) continue;
      out.push({
        collection,
        collectionTitle: level.title || collection,
        volume: String(row.id).split('/').pop(),
        title: row.title,
        editions: volume.editions,
      });
    }
  }
  return out;
}

function TextEditionsContent({ data, setData }) {
  const [volumes, setVolumes] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    canonVolumes().then((v) => { if (live) setVolumes(v); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  if (failed) return <Text c="red">Home did not answer its text library. Reload to try again.</Text>;
  if (!volumes) return <Group gap="xs"><LoadingState componentId="Edition" regionId="rows" label="Reading the editions…" placeholder={EditionShape} /><Text c="dimmed">Reading the editions…</Text></Group>;
  if (!volumes.length) {
    return <StateMessage title="No text here has more than one edition"
      detail="When the library holds the same text in two or more editions, such as two translations of a book, this page is where you choose the one your screens and phones open with." />;
  }

  const set = (collection, volume, edition) => setData((prev) => {
    const next = JSON.parse(JSON.stringify(prev || {}));
    next[collection] = { ...(next[collection] || {}) };
    if (edition) next[collection][volume] = edition;
    else delete next[collection][volume];
    if (!Object.keys(next[collection]).length) delete next[collection];
    return next;
  });

  const byCollection = new Map();
  for (const v of volumes) {
    if (!byCollection.has(v.collection)) byCollection.set(v.collection, []);
    byCollection.get(v.collection).push(v);
  }
  return (
    <Stack>
      {[...byCollection.entries()].map(([collection, vols]) => (
        <SectionCard key={collection} title={vols[0].collectionTitle}>
          <Stack gap="sm">
            {vols.map((v) => (
              <Select
                key={v.volume}
                label={v.title}
                placeholder="The text's own default"
                clearable
                data={v.editions.map((e) => ({ value: e.id, label: e.textOnly ? `${e.title} (text only)` : e.title }))}
                value={data?.[collection]?.[v.volume] ?? null}
                onChange={(edition) => set(collection, v.volume, edition)}
              />
            ))}
          </Stack>
        </SectionCard>
      ))}
      <Text size="sm" c="dimmed">A phone shows this edition until its person chooses another in the page's bar.</Text>
    </Stack>
  );
}

export default function TextEditionsConfig() {
  return (
    <ConfigFormWrapper filePath={configPath('text-editions')} title="Text editions">
      {({ data, setData }) => <TextEditionsContent data={data} setData={setData} />}
    </ConfigFormWrapper>
  );
}

function EditionShape() {
  return <FormShape count={4} inline />;
}
