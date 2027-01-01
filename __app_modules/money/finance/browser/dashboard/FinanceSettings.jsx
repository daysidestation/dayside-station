import { ListShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { useEffect, useState } from 'react'
import { Button, Group, Stack } from '@mantine/core'
import { ErrorState, LoadingState, Sheet } from '@/lib/ui'
import { FinanceLayoutEditor } from './FinanceLayoutEditor.jsx'

function InvalidLayout({ server, save, reload, onDirtyChange }) {
  // A confirmed conflict reload can replace the editor before it clears 'saving'.
  useEffect(() => { onDirtyChange(false) }, [onDirtyChange])
  const [confirm, setConfirm] = useState(false)
  const [failure, setFailure] = useState(null)
  const [pending, setPending] = useState(false)
  async function reset() {
    setConfirm(false)
    setPending(true)
    onDirtyChange('saving')
    try {
      await save({ baseRevision: server.revision, reset: true })
    } catch (error) {
      setFailure(error)
    } finally {
      onDirtyChange(false)
      setPending(false)
    }
  }
  return <>
    <p>Your saved layout is invalid. Finance is showing the default dashboard.</p>
    {failure && <ErrorState title="Could not reset layout" error={failure} retryLabel="Reload"
      onRetry={() => reload().then(() => setFailure(null), setFailure)} />}
    <Button disabled={pending || !!failure} onClick={() => setConfirm(true)}>Reset to defaults</Button>
    <Sheet title="Replace the invalid layout with the default dashboard?" open={confirm} onClose={() => setConfirm(false)}>
      <Group>
        <Button onClick={() => setConfirm(false)}>Cancel</Button>
        <Button onClick={reset}>Confirm reset</Button>
      </Group>
    </Sheet>
  </>
}

export function FinanceSettings({ server, save, reload, error, onDone, onDirtyChange, plans }) {
  return <Stack>
    <Group>
      <Button variant="subtle" onClick={onDone}>Return to dashboard</Button>
      <h2>Dashboard layout</h2>
    </Group>
    {!server ? error
      ? <ErrorState label="Dashboard layout" error={error} onRetry={() => reload().catch(() => {})} />
      : <LoadingState componentId="FinanceSettings" regionId="list" placeholder={FinanceSettingsListShape} label="dashboard layout" />
    : server.status === 'invalid'
      ? <InvalidLayout {...{ server, save, reload, onDirtyChange }} />
      : <FinanceLayoutEditor server={server} plans={plans} onSave={save} onReload={reload}
          onDirtyChange={onDirtyChange} onDone={onDone} />}
  </Stack>
}

function FinanceSettingsListShape() {
  return <ListShape count={6} icon="handle" trailing />;
}
