import { MantineProvider } from '@mantine/core'
import { MemoryRouter } from 'react-router-dom'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DaysideAPI } from '@/lib/api.mjs'
import { peekApiResource, primeApiResource, resetApiResourceCache } from '@/lib/hooks/useApiResource.js'
import { HealthSettings } from '../../cleanup/HealthSettings.jsx'
import { HEALTH_CONTEXT_PATH } from '../../healthCache.js'
import { defaultLayout } from '../defaultLayout.js'
import { edit, startDraft } from './draft.js'
import { useLayoutSave } from './useLayoutSave.js'

vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }))
vi.mock('../../cleanup/CleanupQuestions.jsx', () => ({ useCleanup: () => ({ loading: true }) }))
vi.mock('../../auditor/useAuditorSpend.js', () => ({ useAuditorSpend: () => ({}) }))

const server = { layout: defaultLayout, revision: 'initial', status: 'custom' }
const winner = { layout: null, revision: 'next', status: 'default' }
const alice = { userId: 'alice', dashboard: server, units: { mass: 'kg' } }
const read = () => peekApiResource(HEALTH_CONTEXT_PATH)
const button = name => screen.getByRole('button', { name })
const click = name => fireEvent.click(button(name))
const settings = props => <MantineProvider><MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
  <HealthSettings owner="alice" server={server} onSetupGoals={() => {}} {...props} />
</MemoryRouter></MantineProvider>

beforeEach(() => {
  DaysideAPI.mockReset()
  primeApiResource(HEALTH_CONTEXT_PATH, alice)
})
afterEach(() => {
  cleanup()
  resetApiResourceCache()
})

it('retains the draft through retry and conflict, then reloads only after confirmation', async () => {
  DaysideAPI.mockRejectedValueOnce({ status: 503 }).mockRejectedValueOnce({ status: 409 })
    .mockRejectedValueOnce({ status: 403 }).mockResolvedValueOnce({ ...alice, dashboard: winner })
  const dirty = vi.fn()
  const editing = vi.fn()
  render(settings({ onDirtyChange: dirty, onEditingChange: editing }))
  click('Edit dashboard')
  expect(editing).toHaveBeenLastCalledWith(true)
  expect(screen.queryByText('Edit goals')).toBeNull()
  click('Rename tab')
  fireEvent.change(screen.getByLabelText('Tab name'), { target: { value: 'Main' } })
  click('Apply name')
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  const reload = await screen.findByRole('button', { name: 'Reload' })
  expect(DaysideAPI).toHaveBeenCalledTimes(2)
  expect(button('Main · Home')).toBeTruthy()
  await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(true))
  fireEvent.click(reload)
  click('Confirm reload')
  expect(await screen.findByText(/Could not reload/)).toBeVisible()
  expect(button('Main · Home')).toBeTruthy()
  click('Reload')
  click('Confirm reload')
  await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false))
  expect(button('Today · Home')).toBeTruthy()
  expect(read().dashboard).toEqual(winner)
  click('Done')
  expect(editing).toHaveBeenLastCalledWith(false)
  expect(button('Edit goals')).toBeTruthy()
})

it('says that saving needs a sign-in and keeps the draft, for a 401 only', async () => {
  DaysideAPI.mockRejectedValueOnce({ status: 401 }).mockRejectedValueOnce({ status: 503 })
  const dirty = vi.fn()
  render(settings({ onDirtyChange: dirty }))
  click('Edit dashboard')
  click('Rename tab')
  fireEvent.change(screen.getByLabelText('Tab name'), { target: { value: 'Main' } })
  click('Apply name')
  expect(await screen.findByRole('alert')).toHaveTextContent('Sign in to save your layout.')
  expect(button('Main · Home')).toBeTruthy()
  await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(true))
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(DaysideAPI).toHaveBeenCalledTimes(2))
  await screen.findByRole('button', { name: 'Retry' })
  expect(screen.queryByText(/Sign in to save/)).toBeNull()
  expect(button('Main · Home')).toBeTruthy()
})

it('sends a reset once and isolates a pending write on account switch', async () => {
  let finish
  DaysideAPI.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const { result, rerender } = renderHook(owner => useLayoutSave(owner, server), { initialProps: 'alice' })
  const draft = edit(startDraft(server), { type: 'reset' })
  expect(DaysideAPI).not.toHaveBeenCalled()
  let writes
  act(() => { writes = Promise.allSettled([result.current.save(draft), result.current.save(draft)]) })
  expect(result.current.pending).toBe(true)
  expect(DaysideAPI).toHaveBeenCalledExactlyOnceWith('api/v1/health/dashboard-layout',
    { expectedRevision: 'initial', layout: null }, 'PUT')
  const bob = { userId: 'bob', dashboard: server }
  primeApiResource(HEALTH_CONTEXT_PATH, bob)
  rerender('bob')
  expect(result.current.pending).toBe(false)
  await act(async () => { finish(winner); await writes })
  expect(read()).toEqual(bob)
  expect(result.current.error).toBeNull()
})

it('patches only the dashboard after acknowledgement', async () => {
  const draft = edit(startDraft(server), { type: 'renameTab', tabId: 'today', label: 'Main' })
  const next = { ...server, revision: 'next', layout: draft.present.layout }
  DaysideAPI.mockResolvedValueOnce(next)
  const { result } = renderHook(() => useLayoutSave('alice', server))
  await act(async () => { expect(await result.current.save(draft)).toEqual(next) })
  expect(read()).toEqual({ ...alice, dashboard: next })
  expect(DaysideAPI).toHaveBeenCalledWith('api/v1/health/dashboard-layout',
    { expectedRevision: 'initial', layout: next.layout }, 'PUT')
})

it('reconciles an out-of-order acknowledgement without overwriting a newer revision', async () => {
  const latest = { ...alice, dashboard: { ...server, revision: 'newer' } }
  DaysideAPI.mockImplementationOnce(async () => {
    primeApiResource(HEALTH_CONTEXT_PATH, latest)
    return winner
  }).mockResolvedValueOnce(latest)
  const { result } = renderHook(() => useLayoutSave('alice', server))
  await act(async () => {
    await expect(result.current.save(edit(startDraft(server), { type: 'reset' }))).rejects.toMatchObject({ status: 409 })
  })
  expect(read()).toEqual(latest)
  expect(DaysideAPI.mock.calls[1][0]).toBe(HEALTH_CONTEXT_PATH)
})

it.each([null, { status: 'invalid' }, { status: 'unavailable' }])('keeps %j read-only', server => {
  render(settings({ server }))
  expect(screen.getByText(/read.only/i)).toBeVisible()
  expect(screen.queryByText('Edit dashboard')).toBeNull()
  expect(button('Edit goals')).toBeTruthy()
})

it('shows only structural validation paths and drops the local draft on account change', async () => {
  DaysideAPI.mockRejectedValueOnce({ status: 422, body: { issues: [{ path: 'tabs[0].phone[1]' }] } })
    .mockRejectedValueOnce({ status: 422, body: { issues: [{ path: '/private/file' }] } })
  const { rerender } = render(settings())
  click('Edit dashboard')
  click('Reset to defaults')
  click('Confirm reset')
  expect(DaysideAPI).toHaveBeenCalledOnce()
  expect(await screen.findByText(/tabs\[0\].phone\[1\]/)).toBeVisible()
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(screen.queryByText(/private/)).toBeNull()
  rerender(settings({ owner: 'bob' }))
  expect(button('Edit dashboard')).toBeTruthy()
  expect(screen.queryByText('Retry')).toBeNull()
})

it('surfaces a conflict to a diary writer while the editor is saving', async () => {
  const request = Promise.withResolvers()
  DaysideAPI.mockReturnValueOnce(request.promise)
  const editor = renderHook(() => useLayoutSave('alice', server))
  const diary = renderHook(() => useLayoutSave('alice', server))
  let saving
  act(() => { saving = editor.result.current.save(edit(startDraft(server), { type: 'reset' })) })
  const change = edit(startDraft(server), { type: 'configure', tabId: 'today', tileId: 'meals', options: { hideEmpty: true } })
  await act(async () => { await expect(diary.result.current.save(change)).rejects.toMatchObject({ status: 409 }) })
  await act(async () => { request.resolve(winner); await saving })
  expect(DaysideAPI).toHaveBeenCalledTimes(1)
  expect(diary.result.current.error).toMatchObject({ status: 409 })
})

it('requires fresh owner proof after refusal and never retries the write during a delayed reload', async () => {
  const retry = Promise.withResolvers()
  DaysideAPI.mockRejectedValueOnce({ status: 401 }).mockReturnValueOnce(retry.promise)
  const { result } = renderHook(() => useLayoutSave('alice', server))
  const draft = edit(startDraft(server), { type: 'reset' })
  await act(async () => {
    await expect(result.current.reload()).rejects.toMatchObject({ status: 401 })
    await expect(result.current.save(draft)).rejects.toMatchObject({ status: 409 })
  })
  expect(read()).toBeUndefined()
  let reloading
  act(() => { reloading = Promise.allSettled([result.current.reload()]) })
  expect(result.current.pending).toBe(true)
  expect(read()).toBeUndefined()
  expect(DaysideAPI.mock.calls.map(([path]) => path)).toEqual([HEALTH_CONTEXT_PATH, HEALTH_CONTEXT_PATH])
  await act(async () => {
    retry.resolve({ ...alice, dashboard: winner })
    expect(await reloading).toEqual([{ status: 'fulfilled', value: winner }])
  })
  expect(read()).toEqual({ ...alice, dashboard: winner })
  expect(result.current.error).toBeNull()
})

it.each([true, false])('never publishes another account on reload (evicted %s)', async evicted => {
  if (evicted) resetApiResourceCache(HEALTH_CONTEXT_PATH)
  DaysideAPI.mockResolvedValueOnce({ userId: 'bob', dashboard: winner })
  const { result } = renderHook(() => useLayoutSave('alice', server))
  await act(async () => { await expect(result.current.reload()).rejects.toMatchObject({ status: 409 }) })
  expect(DaysideAPI).toHaveBeenCalledOnce()
  expect(read()).toBeUndefined()
  expect(result.current.error).toMatchObject({ reloadFailed: true })
})

it('drops a delayed layout reload when another account has taken over', async () => {
  const retry = Promise.withResolvers()
  DaysideAPI.mockReturnValueOnce(retry.promise)
  const { result, rerender } = renderHook(owner => useLayoutSave(owner, server), { initialProps: 'alice' })
  let reloading
  act(() => { reloading = result.current.reload() })
  const bob = { userId: 'bob', dashboard: server }
  primeApiResource(HEALTH_CONTEXT_PATH, bob)
  rerender('bob')
  await act(async () => {
    retry.resolve({ ...alice, dashboard: winner })
    await expect(reloading).rejects.toMatchObject({ status: 409 })
  })
  expect(read()).toEqual(bob)
  expect(result.current.error).toBeNull()
})

it('still revokes the same account when the editor closes before refusal', async () => {
  const request = Promise.withResolvers()
  DaysideAPI.mockReturnValueOnce(request.promise)
  const { result, unmount } = renderHook(() => useLayoutSave('alice', server))
  let reloading
  act(() => { reloading = result.current.reload() })
  unmount()
  request.reject({ status: 403 })
  await expect(reloading).rejects.toMatchObject({ status: 403 })
  expect(read()).toBeUndefined()
})

it('retires an old reload across a switch back to the original owner', async () => {
  const request = Promise.withResolvers()
  DaysideAPI.mockReturnValueOnce(request.promise)
  const { result, rerender } = renderHook(owner => useLayoutSave(owner, server), { initialProps: 'alice' })
  let reloading
  act(() => { reloading = result.current.reload() })
  rerender('bob')
  rerender('alice')
  await act(async () => {
    request.resolve({ ...alice, dashboard: winner })
    await expect(reloading).rejects.toMatchObject({ status: 409 })
  })
  expect(read()).toEqual(alice)
  expect(result.current.error).toBeNull()
})
