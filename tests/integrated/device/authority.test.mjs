// @vitest-environment dayside-dom
import express from 'express'
import request from 'supertest'
import { expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { MantineProvider } from '@mantine/core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createScopedAuthRuntime } from '#composition/access/scopedAuth.mjs'
import { createDefaultAuthenticationConfiguration } from '#apps/auth/defaultAuthenticationConfiguration.mjs'
import { foundationGrants } from '#apps/auth/ActionCatalog.mjs'
import { createAuthRouter } from '#api/v1/routers/auth.mjs'
import { tokenResolver } from '#api/middleware/tokenResolver.mjs'
import { signToken } from '#system/auth/jwt.mjs'
import { hashPassword } from '#system/auth/password.mjs'
import { clearToken, setToken } from '#frontend/lib/auth.js'
import SessionsIndex, { SessionRevocationProvider } from '#frontend/modules/Admin/Household/SessionsIndex.jsx'

// Both principals have the same simulated current passkey proof.
vi.mock('#composition/access/accountFactors.mjs', () => ({
  createAccountFactors: () => ({ currentRevision: async () => 1 }),
}))
function store() {
  const files = new Map()
  return {
    readStrictEntry: key => ({ found: files.has(key), value: structuredClone(files.get(key)) }),
    read: key => files.get(key),
    writeAtomic(key, value) { files.set(key, structuredClone(value)); return true },
  }
}

async function station() {
  const dataService = { household: store(), system: store(), user: store() }
  const config = createDefaultAuthenticationConfiguration('fixture-only')
  dataService.system.writeAtomic('config/auth', config)
  const householdId = 'home'
  const members = ['owner', 'member'].map(id => ({
    householdId, accountId: id, alias: id, personId: id, storageKey: id,
    roles: [id], ageClass: 'adult', revision: 1, active: true,
  }))
  dataService.household.writeAtomic('auth/memberships', {
    schema: 'household-memberships/v1', revision: 1, householdId, members,
  })
  dataService.household.writeAtomic('auth/access', {
    schema: 'household-access/v1', revision: 1, grants: foundationGrants(),
  })
  const runtime = createScopedAuthRuntime({
    configService: { getAllHouseholdIds: () => [householdId], householdExists: id => id === householdId,
      getDefaultHouseholdId: () => householdId },
    dataService, enabledHouseholds: [householdId], logger: {},
  })
  const password = 'fixture-only'
  for (const { accountId } of members) runtime.accounts.seedCredential(accountId, await hashPassword(password))
  const app = express()
  const signing = { jwtSecret: config.jwt.secret, jwtConfig: config.jwt, sessionStore: runtime.sessionStore }
  app.use(express.json(), (req, res, next) => {
    req.householdId = householdId
    req.householdBinding = { mapped: true }
    next()
  }, tokenResolver({ ...signing, scopedSessions: runtime.tokenOptions }))
  app.use('/api/v1/auth', createAuthRouter({ ...signing, scopedAuth: runtime.routes, logger: {} }))
  return {
    login(id, userAgent) {
      const session = runtime.sessionStore.create({
        accountId: id, username: id, householdId, userAgent, authMethod: 'passkey',
        factorRevision: 1, credentialRevision: 1, membershipRevision: 1,
      })
      return signToken({ sub: id, hid: householdId, aid: id, sid: session.id },
        config.jwt.secret, { issuer: config.jwt.issuer, expiresIn: 3600 })
    },
    call: (token, path, method = 'get') => request(app)[method]('/api/v1/auth/' + path)
      .set('Authorization', 'Bearer ' + token),
  }
}

it('enforces current authority on one unchanged client and clears its subscribed roster', async ({ onTestFinished }) => {
  const { login, call } = await station()
  const owner = login('owner', 'iPhone Safari/1')
  const member = login('member', 'Linux Firefox/1')
  const household = 'sessions?scope=household'
  await call(owner, household).expect(200)
  await call(member, household).expect(403)
  const self = await call(member, 'sessions').expect(200)
  expect(self.body.sessions).toHaveLength(1)

  // Exercise the browser API, including its handling of HTTP errors.
  const requests = []
  vi.stubGlobal('fetch', async (url, { method, headers }) => {
    const path = new URL(url).pathname.replace('/api/v1/auth/', '')
    const response = await call(headers.Authorization.slice(7), path, method.toLowerCase())
    requests.push([method, path, response.status])
    return new Response(response.text, { status: response.status })
  })
  onTestFinished(() => vi.unstubAllGlobals())
  setToken(owner)
  const view = render(createElement(MantineProvider, null,
    createElement(SessionRevocationProvider, null, createElement(SessionsIndex))))
  onTestFinished(() => { view.unmount(); clearToken() })
  expect(await screen.findByText(/iPhone/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Sign out here' }))
  await waitFor(() => expect(screen.queryByText(/iPhone/)).toBeNull())
  await waitFor(() => expect(requests.at(-1)).toEqual(['GET', 'sessions', 401]))
  expect(screen.queryByText(/iPhone/)).toBeNull()
  await call(owner, household).expect(401)
  act(() => setToken(member))
  expect(screen.queryByText(/iPhone/)).toBeNull()
  expect(await screen.findByText(/Linux/)).toBeVisible()

  const replacement = login('owner', 'iPhone Safari/1')
  await call(replacement, 'sessions/' + self.body.sessions[0].id + '?scope=household', 'delete').expect(200)
  await call(member, 'sessions').expect(401)
  await call(replacement, household).expect(200)
  fireEvent.click(screen.getByRole('button', { name: 'Sign out here' }))
  await waitFor(() => expect(requests).toContainEqual(['DELETE', 'sessions/' + self.body.sessions[0].id, 401]))
  await waitFor(() => expect(screen.queryByText(/Linux/)).toBeNull())
  await waitFor(() => expect(requests.at(-1)).toEqual(['GET', 'sessions', 401]))
  expect(screen.queryByRole('table')).toBeNull()
  act(() => setToken(replacement))
  expect(await screen.findByText(/iPhone/)).toBeVisible()
  await call(replacement, 'logout', 'post').expect(200, { ok: true, revoked: true })
  await call(replacement, household).expect(401)
  fireEvent.click(screen.getByRole('button', { name: 'Sign out here' }))
  await waitFor(() => expect(screen.queryByText(/iPhone/)).toBeNull())
  await waitFor(() => expect(requests.at(-1)).toEqual(['GET', 'sessions', 401]))
  expect(screen.queryByRole('table')).toBeNull()
})
