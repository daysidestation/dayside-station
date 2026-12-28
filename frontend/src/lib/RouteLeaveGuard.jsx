import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react'
import { UNSAFE_LocationContext as LocationContext, useNavigate } from 'react-router-dom'

const GuardContext = createContext(null)

// BrowserRouter doesn't expose a blocker. Keep its last accepted location
// visible to SetupCheck and Routes until the mounted editor releases it.
export function RouteLeaveGuard({ children }) {
  const next = useContext(LocationContext)
  const navigate = useNavigate()
  const [blocked, setBlocked] = useState(false)
  const previous = useRef(next)
  const index = window.history.state?.idx
  const previousIndex = useRef(index)
  const from = previous.current.location
  const to = next.location
  // Restoring a replaced address assigns it a new key.
  const leaving = blocked && (from.pathname !== to.pathname || from.search !== to.search || from.hash !== to.hash)
  useLayoutEffect(() => {
    if (leaving) return
    previous.current = next
    previousIndex.current = index
  }, [next, leaving, index])

  function stay() {
    if (next.navigationType === 'PUSH') navigate(-1)
    else if (next.navigationType === 'POP') {
      // Undo Back or Forward without replacing the destination history entry.
      const delta = previousIndex.current - index
      navigate(Number.isInteger(delta) && delta !== 0 ? delta : 1)
    } else navigate(from, { replace: true, state: from.state })
  }

  return <GuardContext.Provider value={{ setBlocked, leaving, stay }}>
    <LocationContext.Provider value={leaving ? previous.current : next}>
      {children}
    </LocationContext.Provider>
  </GuardContext.Provider>
}

export function useRouteLeaveGuard(blocked) {
  const { setBlocked, leaving, stay } = useContext(GuardContext)
  useLayoutEffect(() => {
    if (!blocked) return
    setBlocked(true)
    return () => setBlocked(false)
  }, [blocked, setBlocked])
  return { leaving, stay }
}
