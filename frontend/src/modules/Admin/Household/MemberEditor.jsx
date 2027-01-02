import React, { useState, useCallback, useContext, useLayoutEffect, useRef } from 'react';
import { DataSlot } from '../../../lib/ui/DataSlot.jsx';
import { dataOutcome } from '../../../lib/ui/dataOutcome.js';
import { ErrorState } from '../../../lib/ui/states.jsx';
import { useRetryRegion } from '../../../lib/ui/useRetryRegion.js';
import { SkeletonText } from '../../../lib/ui/Skeleton.jsx';
import { useLoadingRegion } from '../../../lib/ui/useLoadingRegion.js';
import { SectionCard } from '../../../lib/ui/cards.jsx';
import { useParams } from 'react-router-dom';
import {
  Stack, Group, Text, Badge, Button, Tabs, TextInput, NumberInput, Select,
  Paper, Alert, Divider, Anchor, MultiSelect, CopyButton,
  ActionIcon, Tooltip
} from '@mantine/core';
import {
  IconArrowBack, IconAlertCircle, IconUser,
  IconSettings, IconLink, IconApple, IconHeartbeat, IconShield,
  IconCopy, IconCheck
} from '@tabler/icons-react';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import { DaysideAPI } from '../../../lib/api.mjs';
import { useAdminHousehold } from '../../../hooks/admin/useAdminHousehold';
import SaveBar from '../shared/SaveBar.jsx';
import EditorReadRegion from '../shared/EditorReadRegion.jsx';
import { useUnsavedGuard } from '../shared/useUnsavedGuard.js';
import GuardedLink from '../shared/GuardedLink.jsx';
import { adminDraftOwnerKey, clearAdminDraft, useAdminDraftState } from '../shared/useAdminDraftState.js';
import { HeldPage } from '../../Auth/heldRoute.jsx';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import { useAdminSessionKey } from '../shared/useAdminSessionKey.js';

const AVAILABLE_ROLES = ['parent', 'member', 'kiosk'];
// Owner and Administrator are not profile edits: the owner sets them on the person's Access page, and the server refuses them here.
const MEMBERSHIP_ROLES = ['sysadmin', 'admin', 'household-admin'];
// The server says who the owner is (the household's head). A profile's type alone does not: each parent may have type owner.
const PLACES = { owner: 'Owner', admin: 'Administrator', member: 'Member' };
const placeOf = (profile, place) => PLACES[place]
  ?? ((profile?.roles ?? []).some(role => MEMBERSHIP_ROLES.includes(role)) ? 'Administrator' : 'Member');

function MemberEditor() {
  const { username } = useParams();
  const sessionKey = useAdminSessionKey();
  const householdId = useContext(PublicAuthContext)?.data?.householdId;
  return (
    <HeldPage>
      <MemberEditorSession key={JSON.stringify([sessionKey, householdId, username])}
        username={username} sessionKey={sessionKey} householdId={householdId} />
    </HeldPage>
  );
}

function MemberAccessShape() {
  return <div aria-hidden="true"><SkeletonText width="min(100%, 40ch)" /></div>;
}

function MemberEditorSession({ username, sessionKey, householdId }) {
  const { data, loading, error, reload, refresh } = useApiResource(`/api/v1/admin/household/members/${username}`, {
    dedupe: false, label: 'member profile',
  });
  const access = useApiResource('api/v1/admin/access', { dedupe: false, label: 'member access', retryTransient: false });
  const policy = access.data;
  const sameHousehold = policy?.householdId && (!householdId || policy.householdId === householdId);
  // Only off and warn explicitly authorize editing the legacy profile roles.
  const legacy = sameHousehold && (policy.mode === 'off' || policy.mode === 'warn');
  const person = sameHousehold && policy.catalogAvailable === true && policy.mode === undefined &&
    Array.isArray(policy.subjects) && policy.subjects.find(row => row?.kind === 'person' && row.profileKey === username);
  const known = Boolean(legacy || person?.id);
  const outcome = dataOutcome({ data: known ? policy : null, loading: access.loading, error: access.error || !known });
  const timing = useLoadingRegion('MemberEditorSession', 'access', outcome);
  const refreshing = known && access.loading;
  useLoadingRegion('MemberEditorSession', 'access', refreshing ? 'loading' : access.error ? 'failed' : outcome === 'loading' ? null : outcome, 'refresh');
  const { regionProps, retry } = useRetryRegion(access.reload, refreshing);
  const confirmed = known && !access.loading && !access.error;
  const roleAccess = (
    <DataSlot componentId="MemberEditorSession" regionId="access" name="role access"
      outcome={outcome} timing={timing} placeholder={MemberAccessShape} onRetry={access.reload}
      style={{ minHeight: '2lh' }}>
      {person?.id ? <Anchor component={GuardedLink} inert={confirmed ? undefined : ''}
        to={'/admin/household/access/assignments?' + new URLSearchParams({ household: policy.householdId, person: person.id })}>
        Review role assignments and membership sources
      </Anchor> : <Text size="sm">Profile roles are managed on the Auth tab.</Text>}
    </DataSlot>
  );

  // Keep a refresh warning below the editor so it cannot displace a focused field.
  const accessWarning = (
    <div {...regionProps}>
      {known && access.error && <ErrorState title="Couldn’t refresh role access" error={access.error} onRetry={retry} />}
    </div>
  );

  const back = (
    <Anchor
      component={GuardedLink}
      to="/admin/household/members"
      size="sm"
      style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}
    >
      <IconArrowBack size={14} /> Back to Members
    </Anchor>
  );

  return (
    <EditorReadRegion
      key={JSON.stringify([sessionKey, username])}
      label="Member editor"
      count={7}
      loading={loading && !data?.member}
      refreshing={Boolean(data?.member && loading)}
      refreshFailed={data?.member && error}
      empty={!loading && !error && !data?.member && 'Member not found'}
      error={!data?.member && error}
      errorTitle="Error loading member profile"
      reload={reload}
      back={back}
    >
      {data?.member && <MemberDraft username={username} sessionKey={sessionKey} householdId={householdId}
        refreshProfile={refresh} profileReady={!loading && !error}
        initialProfile={data.member} authStatus={data.authStatus} place={data.place}
        roleAccess={roleAccess} accessWarning={accessWarning} legacy={legacy} confirmed={confirmed} />}
    </EditorReadRegion>
  );
}

function MemberDraft({ username, sessionKey, householdId, initialProfile, authStatus, place,
  roleAccess, accessWarning, legacy, confirmed, refreshProfile, profileReady }) {
  const [saving, setSaving] = useState(null);
  const savingRoles = saving === 'roles';
  const editable = confirmed && legacy && profileReady && !savingRoles;
  const managed = confirmed && !legacy;
  const { generateInvite } = useAdminHousehold();

  const draftKey = adminDraftOwnerKey('member', sessionKey, householdId, username);
  const [profile, setProfile, original, setOriginal] = useAdminDraftState(draftKey, initialProfile);
  const [error, setError] = useState(null);
  const [inviteUrl, setInviteUrl] = useState(null);
  const [recipientCode, setRecipientCode] = useState(null);
  const [inviteLoading, setInviteLoading] = useState(false);

  const dirty = JSON.stringify(profile) !== JSON.stringify(original);

  const rolesChanged = JSON.stringify(profile.roles) !== JSON.stringify(original.roles);
  const saveBlocked = rolesChanged && !editable;

  // A successful read can revoke a role while another tab has a draft.
  // Rebase only roles, before a permission change can unlock the old list.
  const latestRead = useRef(initialProfile);
  useLayoutEffect(() => {
    if (savingRoles || !profileReady || latestRead.current === initialProfile) return;
    latestRead.current = initialProfile;
    if (JSON.stringify(original.roles) === JSON.stringify(initialProfile.roles)) return;
    setOriginal({ ...original, roles: initialProfile.roles });
    setProfile(current => ({ ...current, roles: initialProfile.roles }));
  }, [initialProfile, original, profileReady, savingRoles, setOriginal, setProfile]);

  // A recheck can return a managed assignment after a legacy edit. Keep all
  // other fields, including changes restored by browser Back and Forward.
  useLayoutEffect(() => {
    if (managed && rolesChanged) setProfile(current => ({ ...current, roles: original.roles }));
  }, [managed, rolesChanged, original, setProfile]);

  // Unsaved-changes guard: beforeunload + guarded Admin navigation (audit C1)
  const clearDraft = useCallback(() => clearAdminDraft(draftKey), [draftKey]);
  useUnsavedGuard(dirty, { label: 'member', onDiscard: clearDraft });

  const handleGenerateInvite = useCallback(async () => {
    setInviteLoading(true);
    setInviteUrl(null);
    setRecipientCode(null);
    try {
      const result = await generateInvite(username);
      const fullUrl = `${window.location.origin}${result.inviteUrl}`;
      setInviteUrl(fullUrl);
      setRecipientCode(result.recipientCode);
    } catch (err) {
      setError(err.message || 'Failed to generate invite link');
    } finally {
      setInviteLoading(false);
    }
  }, [username, generateInvite]);

  function updateField(path, value) {
    setProfile(prev => {
      const next = { ...prev };
      const parts = path.split('.');
      let current = next;
      for (let i = 0; i < parts.length - 1; i++) {
        current[parts[i]] = { ...(current[parts[i]] || {}) };
        current = current[parts[i]];
      }
      current[parts[parts.length - 1]] = value;
      return next;
    });
  }

  function getField(path) {
    if (!profile) return '';
    const parts = path.split('.');
    let current = profile;
    for (const part of parts) {
      if (current == null) return '';
      current = current[part];
    }
    return current ?? '';
  }

  function getNumericField(path) {
    const val = getField(path);
    if (val === '' || val == null) return '';
    return Number(val);
  }

  const handleSave = useCallback(async () => {
    if (saveBlocked) return;
    setSaving(rolesChanged ? 'roles' : 'profile');
    setError(null);
    try {
      // The server merges fields. A display-name edit must never replay a
      // stale roles array, even if the access check is still outstanding.
      const changes = { ...profile };
      if (!rolesChanged) delete changes.roles;
      const saved = await DaysideAPI(`/api/v1/admin/household/members/${username}`, changes, 'PUT');
      const acknowledged = Object.hasOwn(saved?.member ?? {}, 'roles') ? saved.member.roles : profile.roles;
      if (rolesChanged) {
        // A GET overlapping this write can carry pre-commit roles, even if
        // delivered later. Supersede it and unlock only after a fresh read.
        setOriginal({ ...profile, roles: acknowledged });
        setProfile(current => ({ ...current, roles: acknowledged }));
        try {
          await refreshProfile({ followSuperseding: true });
        } catch {
          // EditorReadRegion owns read errors and Retry. The PUT succeeded.
        }
      } else {
        // This patch omitted roles, so retain any concurrent profile update.
        const roles = latestRead.current !== initialProfile ? latestRead.current.roles : acknowledged;
        setOriginal({ ...profile, roles });
        if (JSON.stringify(roles) !== JSON.stringify(profile.roles)) {
          setProfile(current => ({ ...current, roles }));
        }
      }
    } catch (err) {
      setError(err.message || 'Failed to save profile');
    } finally {
      setSaving(null);
    }
  }, [username, profile, initialProfile, refreshProfile, saveBlocked, rolesChanged, setOriginal, setProfile]);

  const handleRevert = useCallback(() => {
    setProfile(JSON.parse(JSON.stringify(original)));
    setError(null);
  }, [original]);

  return (
    <Stack gap="md" p="md">
      {/* Header */}
      <Anchor
        component={GuardedLink}
        to="/admin/household/members"
        size="sm"
        style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}
      >
        <IconArrowBack size={14} /> Back to Members
      </Anchor>

      {/* Shared save/revert chrome (audit C5) */}
      <SaveBar
        title={(
          <Group gap="sm" align="center">
            <Text size="xl" fw={700}>{profile.display_name || username}</Text>
            <Badge variant="light" color="blue">{username}</Badge>
          </Group>
        )}
        dirty={dirty}
        saving={Boolean(saving)}
        saveDisabled={saveBlocked}
        onSave={handleSave}
        onRevert={handleRevert}
      />

      {error && (
        <Alert
          icon={<IconAlertCircle size={16} />}
          color="red"
          title="Error"
          withCloseButton
          onClose={() => setError(null)}
        >
          {error}
        </Alert>
      )}

      {roleAccess}
      <Divider />

      {/* Tabbed editor */}
      <Tabs defaultValue="identity">
        <Tabs.List>
          <Tabs.Tab value="identity" leftSection={<IconUser size={14} />}>Identity</Tabs.Tab>
          <Tabs.Tab value="preferences" leftSection={<IconSettings size={14} />}>Preferences</Tabs.Tab>
          <Tabs.Tab value="identities" leftSection={<IconLink size={14} />}>Identities</Tabs.Tab>
          <Tabs.Tab value="nutribot" leftSection={<IconApple size={14} />}>Nutribot</Tabs.Tab>
          <Tabs.Tab value="fitness" leftSection={<IconHeartbeat size={14} />}>Fitness</Tabs.Tab>
          <Tabs.Tab value="auth" leftSection={<IconShield size={14} />}>Auth</Tabs.Tab>
        </Tabs.List>

        {/* Identity Tab */}
        <Tabs.Panel value="identity" pt="md">
          <Paper withBorder p="md">
            <Stack gap="sm">
              <TextInput
                label="Display Name"
                value={getField('display_name')}
                onChange={(e) => updateField('display_name', e.currentTarget.value)}
              />
              <TextInput
                label="Email"
                value={getField('email')}
                onChange={(e) => updateField('email', e.currentTarget.value)}
              />
              <NumberInput
                label="Birth Year"
                value={getNumericField('birthyear')}
                onChange={(val) => updateField('birthyear', val)}
                min={1900}
                max={2100}
                hideControls
              />
              <Select
                label="Type"
                value={getField('type') || null}
                onChange={(val) => updateField('type', val)}
                disabled={original?.type === 'owner'}
                description={original?.type === 'owner' ? 'Set with the household. The owner hands ownership over on the Access page.' : undefined}
                data={[
                  { value: 'owner', label: 'Owner', disabled: true },
                  { value: 'family_member', label: 'Family Member' },
                ]}
              />
              <Select
                label="Group"
                value={getField('group') || null}
                onChange={(val) => updateField('group', val)}
                data={[
                  { value: 'primary', label: 'Primary' },
                  { value: 'secondary', label: 'Secondary' },
                ]}
              />
              <TextInput
                label="Group Label"
                description='e.g. "Dad", "Mom"'
                value={getField('group_label')}
                onChange={(e) => updateField('group_label', e.currentTarget.value)}
              />
              <TextInput
                label="Username"
                value={getField('username')}
                readOnly
                variant="filled"
              />
            </Stack>
          </Paper>
        </Tabs.Panel>

        {/* Preferences Tab */}
        <Tabs.Panel value="preferences" pt="md">
          <Paper withBorder p="md">
            <Stack gap="sm">
              <Select
                label="Timezone"
                value={getField('preferences.timezone') || null}
                onChange={(val) => updateField('preferences.timezone', val)}
                data={[
                  { value: 'America/New_York', label: 'America/New_York (Eastern)' },
                  { value: 'America/Chicago', label: 'America/Chicago (Central)' },
                  { value: 'America/Denver', label: 'America/Denver (Mountain)' },
                  { value: 'America/Los_Angeles', label: 'America/Los_Angeles (Pacific)' },
                  { value: 'America/Anchorage', label: 'America/Anchorage (Alaska)' },
                  { value: 'Pacific/Honolulu', label: 'Pacific/Honolulu (Hawaii)' },
                  { value: 'Europe/London', label: 'Europe/London (GMT)' },
                  { value: 'Europe/Paris', label: 'Europe/Paris (CET)' },
                  { value: 'Europe/Berlin', label: 'Europe/Berlin (CET)' },
                  { value: 'Asia/Tokyo', label: 'Asia/Tokyo (JST)' },
                  { value: 'Asia/Shanghai', label: 'Asia/Shanghai (CST)' },
                  { value: 'Asia/Kolkata', label: 'Asia/Kolkata (IST)' },
                  { value: 'Australia/Sydney', label: 'Australia/Sydney (AEST)' },
                  { value: 'UTC', label: 'UTC' },
                ]}
                searchable
              />
              <Select
                label="Units"
                value={getField('preferences.units') || null}
                onChange={(val) => updateField('preferences.units', val)}
                data={[
                  { value: 'imperial', label: 'Imperial' },
                  { value: 'metric', label: 'Metric' },
                ]}
              />
              <TextInput
                label="Language"
                description="Language code (e.g. en, es, fr)"
                value={getField('preferences.language')}
                onChange={(e) => updateField('preferences.language', e.currentTarget.value)}
                placeholder="en"
              />
            </Stack>
          </Paper>
        </Tabs.Panel>

        {/* Identities Tab */}
        <Tabs.Panel value="identities" pt="md">
          <SectionCard variant="form" title="Telegram">
            <Stack gap="sm">
              <TextInput
                label="User ID"
                value={getField('identities.telegram.user_id')}
                onChange={(e) => updateField('identities.telegram.user_id', e.currentTarget.value)}
              />
              <TextInput
                label="Default Bot"
                value={getField('identities.telegram.default_bot')}
                onChange={(e) => updateField('identities.telegram.default_bot', e.currentTarget.value)}
              />
            </Stack>
          </SectionCard>
        </Tabs.Panel>

        {/* Nutribot Tab */}
        <Tabs.Panel value="nutribot" pt="md">
          <SectionCard variant="form" title="Nutrition Goals">
            <Stack gap="sm">
              <Group grow>
                <NumberInput
                  label="Calories Min"
                  value={getNumericField('apps.nutribot.goals.calories_min')}
                  onChange={(val) => updateField('apps.nutribot.goals.calories_min', val)}
                  min={0}
                />
                <NumberInput
                  label="Calories Max"
                  value={getNumericField('apps.nutribot.goals.calories_max')}
                  onChange={(val) => updateField('apps.nutribot.goals.calories_max', val)}
                  min={0}
                />
              </Group>
              <Group grow>
                <NumberInput
                  label="Protein (g)"
                  value={getNumericField('apps.nutribot.goals.protein')}
                  onChange={(val) => updateField('apps.nutribot.goals.protein', val)}
                  min={0}
                />
                <NumberInput
                  label="Carbs (g)"
                  value={getNumericField('apps.nutribot.goals.carbs')}
                  onChange={(val) => updateField('apps.nutribot.goals.carbs', val)}
                  min={0}
                />
              </Group>
              <Group grow>
                <NumberInput
                  label="Fat (g)"
                  value={getNumericField('apps.nutribot.goals.fat')}
                  onChange={(val) => updateField('apps.nutribot.goals.fat', val)}
                  min={0}
                />
                <NumberInput
                  label="Fiber (g)"
                  value={getNumericField('apps.nutribot.goals.fiber')}
                  onChange={(val) => updateField('apps.nutribot.goals.fiber', val)}
                  min={0}
                />
              </Group>
              <NumberInput
                label="Sodium (mg)"
                value={getNumericField('apps.nutribot.goals.sodium')}
                onChange={(val) => updateField('apps.nutribot.goals.sodium', val)}
                min={0}
              />
            </Stack>
          </SectionCard>
        </Tabs.Panel>

        {/* Fitness Tab */}
        <Tabs.Panel value="fitness" pt="md">
          <SectionCard variant="form" title="Heart Rate Zone Overrides">
            <Stack gap="sm">
              <NumberInput
                label="Active (bpm)"
                value={getNumericField('apps.fitness.heart_rate_zones.active')}
                onChange={(val) => updateField('apps.fitness.heart_rate_zones.active', val)}
                min={0}
              />
              <NumberInput
                label="Warm (bpm)"
                value={getNumericField('apps.fitness.heart_rate_zones.warm')}
                onChange={(val) => updateField('apps.fitness.heart_rate_zones.warm', val)}
                min={0}
              />
              <NumberInput
                label="Hot (bpm)"
                value={getNumericField('apps.fitness.heart_rate_zones.hot')}
                onChange={(val) => updateField('apps.fitness.heart_rate_zones.hot', val)}
                min={0}
              />
              <NumberInput
                label="Fire (bpm)"
                value={getNumericField('apps.fitness.heart_rate_zones.fire')}
                onChange={(val) => updateField('apps.fitness.heart_rate_zones.fire', val)}
                min={0}
              />
            </Stack>
          </SectionCard>
        </Tabs.Panel>

        {/* Auth Tab */}
        <Tabs.Panel value="auth" pt="md">
          <Stack gap="md">
            {/* Roles Section */}
            <SectionCard variant="form" title="Roles">
              <MultiSelect
                label="Assigned Roles"
                description="Changing profile roles signs this person out everywhere."
                readOnly={!editable}
                // Reserve the remove button's width when a pill is read-only.
                styles={{ pill: editable ? {} : { paddingInlineEnd: '2em' } }}
                data={AVAILABLE_ROLES}
                value={(getField('roles') || []).filter(role => !MEMBERSHIP_ROLES.includes(role))}
                onChange={(value) => editable && updateField('roles', [...value, ...(getField('roles') || []).filter(role => MEMBERSHIP_ROLES.includes(role))])}
                placeholder="Select roles"
                searchable
                clearable
              />
            </SectionCard>

            {/* Auth Status Section */}
            <SectionCard variant="form" title="Auth Status" data-member-auth-status>
              <Stack gap="xs">
                <Group gap="sm">
                  <Text size="sm" c="dimmed" w={120}>Password set:</Text>
                  <Badge
                    color={authStatus?.hasPassword ? 'green' : 'red'}
                    variant="light"
                    size="sm"
                  >
                    {authStatus?.hasPassword ? 'Yes' : 'No'}
                  </Badge>
                </Group>
                <Group gap="sm">
                  <Text size="sm" c="dimmed" w={120}>Last login:</Text>
                  <Text size="sm">
                    {authStatus?.lastLogin
                      ? new Date(authStatus.lastLogin).toLocaleString()
                      : 'Never'}
                  </Text>
                </Group>
                <Group gap="sm">
                  <Text size="sm" c="dimmed" w={120}>Invited by:</Text>
                  <Text size="sm">{authStatus?.invitedBy || 'N/A'}</Text>
                </Group>
                {authStatus?.invitedAt && (
                  <Group gap="sm">
                    <Text size="sm" c="dimmed" w={120}>Invited at:</Text>
                    <Text size="sm">
                      {new Date(authStatus.invitedAt).toLocaleString()}
                    </Text>
                  </Group>
                )}
              </Stack>
            </SectionCard>

            {/* Invite Link Section */}
            <SectionCard variant="form" title="Invite Link">
              <Stack gap="sm">
                <Text size="sm" c="dimmed">
                  Generate a one-time invite link for this user to set their password.
                  Existing accounts must confirm their current password.
                </Text>
                <Button
                  variant="light"
                  onClick={handleGenerateInvite}
                  loading={inviteLoading}
                  size="sm"
                >
                  Generate Invite Link
                </Button>
                {recipientCode && (
                  <TextInput
                    label="Recipient code"
                    description="Give the recipient this code in person. Send the link separately. It expires in 15 minutes."
                    value={recipientCode}
                    readOnly
                  />
                )}
                {inviteUrl && (
                  <Group gap="xs" align="flex-end">
                    <TextInput
                      label="Invite URL"
                      value={inviteUrl}
                      readOnly
                      variant="filled"
                      style={{ flex: 1 }}
                    />
                    <CopyButton value={inviteUrl} timeout={2000}>
                      {({ copied, copy }) => (
                        <Tooltip label={copied ? 'Copied' : 'Copy'} withArrow position="right">
                          <ActionIcon
                            color={copied ? 'teal' : 'gray'}
                            variant="subtle"
                            onClick={copy}
                            mb={2}
                          >
                            {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                          </ActionIcon>
                        </Tooltip>
                      )}
                    </CopyButton>
                  </Group>
                )}
              </Stack>
            </SectionCard>

            {legacy && <SectionCard variant="form" title="Place in the household" inert={editable ? undefined : ''}>
              <Group gap="sm">
                <Badge variant="light" data-testid="member-place">{placeOf(original, place)}</Badge>
                <Text size="sm" c="dimmed">Owner and Administrator are set by the owner.</Text>
                <Anchor component={GuardedLink} size="sm" to={`/admin/access/person/${encodeURIComponent(username)}`}>Change it on this person’s Access page</Anchor>
              </Group>
            </SectionCard>}
          </Stack>
        </Tabs.Panel>
      </Tabs>
      {accessWarning}
    </Stack>
  );
}

export default MemberEditor;
