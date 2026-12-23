import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Avatar,
  Button,
  Card,
  Drawer,
  Group,
  Stack,
  Tabs,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { subscribeToken } from '../../../lib/auth.js';
import { useVisibleRefresh } from '../../../lib/hooks/useVisibleRefresh.js';
import NfcTagDetail from './NfcTagDetail.jsx';
import { nfcRequest, lookupUid } from './nfcApi.js';

import { IconBolt, IconDisc, IconTag, IconUser } from '@tabler/icons-react';
import { formatRelativeTime } from '../utils/formatters.js';

const rowIcons = { content: IconDisc, person: IconUser, action: IconBolt, unmapped: IconTag };

const tabs = { content: 'Media', person: 'Person', action: 'Triggers' };
const REFUSED = {
  401: 'Sign in again to manage NFC tags.',
  403: 'NFC tags are only for accounts with the owner or admin role in this household. Your account does not have either one.',
};
const compact = (value) => value.toLowerCase().replace(/[:_\s-]/g, '');

export default function NfcTags() {
  const [kind, setKind] = useState('content');
  const [tags, setTags] = useState(null);
  const [filter, setFilter] = useState('');
  const [lookup, setLookup] = useState('');
  const [sheet, setSheet] = useState(false);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [refused, setRefused] = useState(null);
  const [saving, setSaving] = useState(false);
  const [writeError, setWriteError] = useState('');
  const selected = useRef(null);
  const pending = useRef({});
  const clear = useCallback(() => {
    Object.values(pending.current).forEach((controller) => controller.abort());
    pending.current = {};
    setSaving(false);
    setWriteError('');
    selected.current = null;
    setDetail(null);
    setTags(null);
    setSheet(false);
    setFilter('');
    setLookup('');
  }, []);
  const read = useCallback(
    async (uid, poll = false) => {
      if (pending.current.write) return;
      const key = uid ? 'detail' : 'list';
      if (poll && pending.current[key]) return;
      pending.current[key]?.abort();
      const controller = new AbortController();
      pending.current[key] = controller;
      try {
        const result = await nfcRequest(uid ? { op: 'read', uid } : { op: 'read' }, controller.signal);
        if (controller.signal.aborted) return;
        if (uid) {
          if (result.admin?.uid !== compact(uid)) throw Error();
          setDetail(result.admin);
          setSheet(false);
        } else {
          if (!Array.isArray(result.tags)) throw Error();
          setTags(result.tags);
          setRefused(null);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        const status = err.status ?? err.statusCode;
        if (REFUSED[status]) clear();
        if (!uid) setRefused(REFUSED[status] ?? null);
        if (uid && !poll) {
          selected.current = null;
          setDetail(null);
        }
        setError(uid ? 'Unable to inspect this tag.' : 'Unable to load NFC tags.');
      } finally {
        if (pending.current[key] === controller) delete pending.current[key];
      }
    },
    [clear],
  );
  const refresh = useCallback(
    (poll = false) => {
      if (!poll) setError('');
      read(null, poll);
      if (selected.current) read(selected.current, poll);
    },
    [read],
  );
  const poll = useCallback(() => refresh(true), [refresh]);
  useVisibleRefresh({ intervalMs: 10000, reload: refresh, poll, refreshOnFocus: true });
  useEffect(() => {
    refresh();
    const unsubscribe = subscribeToken(() => {
      clear();
      refresh();
    });
    return () => {
      unsubscribe();
      Object.values(pending.current).forEach((controller) => controller.abort());
    };
  }, [clear, refresh]);
  function inspect(uid) {
    if (pending.current.write) return;
    setWriteError('');
    selected.current = uid;
    setError('');
    setDetail(null);
    read(uid);
  }
  async function save(command) {
    if (pending.current.write || selected.current !== command.uid) return;
    pending.current.detail?.abort();
    pending.current.list?.abort();
    const controller = new AbortController();
    pending.current.write = controller;
    setSaving(true);
    setWriteError('');
    setError('');
    try {
      const { admin } = await nfcRequest(command, controller.signal);
      if (controller.signal.aborted) return;
      if (admin?.uid !== command.uid || !admin.revision) throw Error();
      setFilter('');
      if (admin.kind === 'unmapped') {
        selected.current = null;
        setDetail(null);
        setSheet(true);
      } else {
        setKind(admin.kind);
        setDetail(admin);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setDetail(null);
      if ([401, 403].includes(err.status)) {
        clear();
        setError('Permission denied. Refresh to check your access.');
        return;
      }
      setWriteError(
        err.status === 409
          ? 'Tag changed elsewhere. Review the current assignment before editing again.'
          : 'Unable to save. Check the current assignment and your choices.',
      );
    } finally {
      if (pending.current.write === controller) {
        delete pending.current.write;
        setSaving(false);
        if (!controller.signal.aborted) {
          read(null);
          if (selected.current) read(selected.current);
        }
      }
    }
  }
  function rows(type) {
    const query = filter.trim().toLowerCase();
    const matches = tags?.filter(
      (row) =>
        row.kind === type &&
        ([row.title, row.subtitle, row.lastReader, row.uid].some((value) =>
          String(value ?? '')
            .toLowerCase()
            .includes(query),
        ) ||
          (compact(query) && row.uid.includes(compact(query)))),
    );
    const Icon = rowIcons[type];
    return (
      <Card withBorder>
        <Stack gap="sm">
          {matches?.length ? (
            matches.map((row) => (
              <UnstyledButton key={row.uid} onClick={() => inspect(row.uid)}>
                <Group wrap="nowrap">
                  <Avatar src={row.thumb} radius={type === 'person' ? 'xl' : 'sm'} alt="">
                    <Icon size={20} />
                  </Avatar>
                  <div style={{ flex: 1 }}>
                    <Text fw={600}>{row.title || row.subtitle || row.uid.slice(-4)}</Text>
                    <Text size="sm" c="dimmed">
                      {[row.subtitle, row.uid.slice(-4)].filter(Boolean).join(' · ')}
                    </Text>
                  </div>
                  <Text size="xs" c="dimmed">
                    {[row.lastReader, row.lastUsedAtMs && formatRelativeTime(row.lastUsedAtMs)]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </Group>
              </UnstyledButton>
            ))
          ) : (
            <Text c="dimmed">{tags ? 'No matching tags' : error ? 'No tags to show.' : 'Loading tags…'}</Text>
          )}
        </Stack>
      </Card>
    );
  }
  const search = (
    <TextInput label="Filter tags" value={filter} onChange={(event) => setFilter(event.currentTarget.value)} />
  );
  if (refused) {
    return (
      <Stack gap="lg">
        <span className="ds-page-title">NFC tags</span>
        <Alert color="gray">{refused}</Alert>
      </Stack>
    );
  }
  return (
    <Stack gap="lg">
      <Group justify="space-between" className="ds-page-header">
        <span className="ds-page-title">NFC tags</span>
        <Button variant="light" onClick={() => setSheet(true)}>
          Unassigned
        </Button>
      </Group>
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      <Tabs value={kind} onChange={setKind}>
        <Tabs.List>
          {Object.entries(tabs).map(([key, label]) => (
            <Tabs.Tab value={key} key={key}>
              {label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs>
      {search}
      {rows(kind)}
      <Drawer
        opened={sheet}
        onClose={() => {
          pending.current.detail?.abort();
          selected.current = null;
          setSheet(false);
          setError('');
        }}
        title="Unassigned tags"
        position="right"
      >
        <Stack>
          {search}
          {rows('unmapped')}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const uid = lookupUid(lookup, tags);
              if (uid) inspect(uid);
              else setError('Enter a full UID with 4, 7 or 10 bytes.');
            }}
          >
            <Stack>
              <TextInput
                required
                label="Full tag UID"
                value={lookup}
                onChange={(event) => setLookup(event.currentTarget.value)}
              />
              <Button type="submit" disabled={!lookupUid(lookup, tags)}>
                Look up tag
              </Button>
            </Stack>
          </form>
          {error && <Text c="red">{error}</Text>}
        </Stack>
      </Drawer>
      <NfcTagDetail
        key={detail?.uid || 'closed'}
        detail={detail}
        onSave={save}
        saving={saving}
        error={writeError}
        onClose={() => {
          pending.current.detail?.abort();
          selected.current = null;
          setDetail(null);
        }}
        onRefresh={() => refresh()}
      />
    </Stack>
  );
}
