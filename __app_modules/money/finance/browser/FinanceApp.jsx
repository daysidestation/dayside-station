import { GridShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import '@mantine/core/styles.css'
import { ActionIcon, Avatar, Button, Group, Menu, NativeSelect } from '@mantine/core'
import { IconCashBanknote } from '@tabler/icons-react'
import moment from 'moment'
import useDocumentTitle from '@/hooks/useDocumentTitle.js'
import { useRouteLeaveGuard } from '@/lib/RouteLeaveGuard.jsx'
import { getUser } from '@/lib/auth.js'
import { AccessSessionContext, scopedSessionKey } from '@/modules/Auth/useAccessSession.js'
import { PACKS } from '@/lib/theme/packs.mjs'
import { DS_TOKENS } from '@/lib/theme/tokens.mjs'
import {
  ActionMenu, AppChrome, AppThemeProvider, AppView, ColorSchemeMenu, DismissStackProvider,
  EmptyState, ErrorState, LoadingState, Sheet, UiIcon, useCompactViewport,
} from '@/lib/ui'
import { DashboardGrid } from '@/lib/dashboard/DashboardGrid.jsx'
import { canSwap, tileTypes } from '../portable/contracts/finance/dashboard.mjs'
import { defaultLayout } from './dashboard/defaultLayout.js'
import { FinanceSettings } from './dashboard/FinanceSettings.jsx'
import { FinanceTile } from './dashboard/FinanceTile.jsx'
import { useFinanceData } from './hooks/useFinanceData.mjs'
import { useFinanceLayout } from './hooks/useFinanceLayout.js'
import { FinanceDataContext } from './FinanceDataContext.jsx'
import { FinanceErrorBoundary } from './FinanceErrorBoundary.jsx'
import DrawerHost from './DrawerHost.jsx'
import './FinanceApp.scss'

const catalog = { tileTypes, canSwap }
const gridClasses = {
  grid: 'finance-dashboard-grid',
  tile: 'finance-dashboard-tile',
  panel: 'finance-dashboard-panel',
  summary: 'finance-dashboard-summary',
  divider: 'finance-trend-divider',
}

// Opt the dashboard into shared appearance settings without changing embedded widgets.
const financePack = {
  ...PACKS.finance, localPortals: true,
  light: { ...PACKS.finance, colors: { ...PACKS.finance.colors, background: DS_TOKENS.light.colors.background } },
  colors: DS_TOKENS.colors, status: DS_TOKENS.status, accent: DS_TOKENS.status.info,
}

export default function FinanceApp() {
  useDocumentTitle('Finance')
  const session = useContext(AccessSessionContext)
  const legacy = session ? null : getUser()
  const owner = session?.personId ?? legacy?.sub
  const household = session?.householdId ?? legacy?.hid
  const sessionKey = session ? scopedSessionKey(session) : JSON.stringify([owner, household, legacy?.sid])
  const scope = useMemo(() => ({ owner, household }), [owner, household])
  return <AppThemeProvider pack={financePack} className="finance-theme"
    style={{ '--fin-heading': PACKS.finance.colors.background }}>
    <DismissStackProvider key={sessionKey}>
      <FinanceShell scope={scope} />
    </DismissStackProvider>
  </AppThemeProvider>
}

// Hold the editor on Back until its owner decides whether to leave.
function useDashboardRoute(layout) {
  const location = useLocation()
  const navigate = useNavigate()
  const [dirty, setDirty] = useState(false)
  const { leaving, stay } = useRouteLeaveGuard(!!dirty)
  const params = new URLSearchParams(location.search)
  const settings = params.get('settings') === '1'
  const origin = useRef(null)
  const requested = origin.current?.key === location.key ? origin.current.id : params.get('tab')
  const tab = layout.tabs.find(item => item.id === requested) ?? layout.tabs.find(item => item.id === layout.home)
  useLayoutEffect(() => {
    if (settings) origin.current = location.state?.financeOrigin
  }, [location, settings])
  useEffect(() => {
    if (!dirty) return
    const warn = event => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const destination = (id, edit = false) => {
    const query = new URLSearchParams(location.search)
    query.set('tab', id)
    if (edit) query.set('settings', '1')
    else query.delete('settings')
    return { pathname: location.pathname, search: query.toString(), hash: location.hash }
  }
  const openSettings = () => {
    if (!settings) navigate(destination(tab.id, true), {
      state: { ...location.state, financeOrigin: { key: location.key, id: tab.id } },
    })
  }
  const done = () => location.state?.financeOrigin ? navigate(-1) : navigate(destination(tab.id), { replace: true })
  const guard = <Sheet open={!!leaving && dirty !== 'saving'} title="Discard dashboard changes?" onClose={stay}>
    <Group>
      <Button onClick={stay}>Stay</Button>
      <Button onClick={() => setDirty(false)}>Discard</Button>
    </Group>
  </Sheet>
  return { tab, settings, openSettings, done, setDirty, guard, href: id => destination(id) }
}

function Actions({ finance, payroll, owner, openSettings }) {
  const compact = useCompactViewport()
  return <>
    {compact ? <ActionMenu trigger={<ActionIcon variant="subtle" aria-label="Finance actions"><UiIcon name="menu" /></ActionIcon>}>
      <Menu.Item disabled={finance.refreshing} onClick={finance.refresh}>Refresh finance data</Menu.Item>
      <Menu.Item onClick={payroll}>Sync payroll</Menu.Item>
    </ActionMenu> : <>
      <ActionIcon className="ds-touch-target" variant="subtle" aria-label="Refresh finance data" title="Refresh finance data"
        loading={finance.refreshing} onClick={finance.refresh}><UiIcon name="refresh" /></ActionIcon>
      <ActionIcon className="ds-touch-target" variant="subtle" aria-label="Sync payroll" title="Sync payroll"
        onClick={payroll}><IconCashBanknote /></ActionIcon>
    </>}
    <ColorSchemeMenu />
    <ActionIcon className="ds-touch-target" variant="subtle" aria-label="Finance settings"
      title={owner + ' · Finance settings'} onClick={openSettings}>
      <Avatar size={32} radius="xl" src={'/api/v1/static/img/users/' + encodeURIComponent(owner)} alt={owner}>
        {owner[0].toUpperCase()}
      </Avatar>
      <span className="finance-account-badge"><UiIcon name="settings" size={14} /></span>
    </ActionIcon>
  </>
}

function FinanceShell({ scope }) {
  const finance = useFinanceData(scope)
  const preferences = useFinanceLayout(scope)
  const { server, reload, error } = preferences
  const layout = server?.layout ?? defaultLayout
  const route = useDashboardRoute(layout)
  const { tab, settings, openSettings } = route
  const { data, load } = finance
  const context = useMemo(() => ({ reload: load }), [load])
  const budgets = data?.budgets ?? {}
  const keys = Object.keys(budgets)
  const [selected, select] = useState()
  const today = moment().format('YYYY-MM-DD')
  const year = keys.includes(selected) ? selected : keys.find(key =>
    today >= budgets[key].budgetStart && today <= budgets[key].budgetEnd) ?? keys[0]
  if (year !== selected) select(year)
  const [detail, setDetail] = useState(null)
  const view = JSON.stringify([year, tab.id, settings])
  const descriptor = detail?.view === view ? detail.content : null
  if (detail && !descriptor) setDetail(null)
  const setDrawerContent = content => setDetail(content ? { view, content } : null)
  const owner = server?.owner || scope.owner || 'Account'
  const household = server?.household || scope.household
  const actions = [
    year && <NativeSelect key="year" className="finance-year" aria-label="Budget year" value={year}
      data={keys.map(key => ({ value: key, label: key.slice(0, 4) + ' Budget' }))}
      onChange={event => select(event.currentTarget.value)} />,
    <Actions key="actions" {...{ finance, owner, openSettings }}
      payroll={() => setDrawerContent({ type: 'payroll', title: 'Sync Payroll' })} />,
  ]
  const notices = !settings && <div className="finance-notices">
    {finance.error && data && <div role="alert">Refresh failed. Showing the last loaded data.
      <Button variant="subtle" onClick={finance.retry}>Retry</Button></div>}
    {!server && error && <div role="alert">Layout unavailable. Showing defaults.
      <Button variant="subtle" onClick={() => reload().catch(() => {})}>Retry</Button></div>}
    {server?.status === 'invalid' && <div role="alert">Saved layout invalid. Showing defaults.
      <Button variant="subtle" onClick={openSettings}>Review layout</Button></div>}
  </div>

  return <FinanceDataContext.Provider value={context}>
    <AppChrome app="Finance" width="fluid"
      tabs={!settings && layout.tabs.length > 1 ? layout.tabs.map(({ id, label }) => ({ id, label, href: route.href(id) })) : []}
      activeTab={tab.id} headerActions={actions} notices={notices}>
      <AppView active={!settings}>
        {!data ? finance.error
          ? <ErrorState label="Finance data" error={finance.error.error} onRetry={finance.retry} />
          : <LoadingState componentId="FinanceShell" regionId="grid" placeholder={FinanceShellGridShape} label="finance data" />
        : !year ? <EmptyState title="No budgets available" />
        : <DashboardGrid namespace="finance-dashboard" tab={tab} catalog={catalog} classes={gridClasses} viewportLayout
            owner={JSON.stringify([owner, household])}
            renderTile={(id, tile) => <FinanceTile key={JSON.stringify([tab.id, id, year])}
              tile={tile} budget={budgets[year]} mortgage={data.mortgage}
              setDrawerContent={setDrawerContent} onSettings={openSettings} />} />}
      </AppView>
      {settings && <FinanceSettings {...preferences} onDone={route.done}
        onDirtyChange={route.setDirty} plans={data?.mortgage?.paymentPlans} />}
      <Sheet open={!!descriptor} onClose={() => setDetail(null)} title={descriptor?.title} placement="side">
        <div className="txn-drawer">
          <FinanceErrorBoundary label="Drawer">
            <DrawerHost descriptor={descriptor} budget={budgets[year]} mortgage={data?.mortgage} />
          </FinanceErrorBoundary>
        </div>
      </Sheet>
      {route.guard}
    </AppChrome>
  </FinanceDataContext.Provider>
}

function FinanceShellGridShape() {
  return <GridShape count={6} ratio="2 / 1" />;
}
