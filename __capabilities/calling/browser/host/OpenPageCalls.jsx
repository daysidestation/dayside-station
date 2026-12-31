import { useOpenPageEntry } from '../session/useCallEntry.js';
import { CallHostProvider } from './CallHost.jsx';

/** Keep the page mounted across calls. Its owner decides where to draw the ring and the joined session. */
export function OpenPageCalls({ deviceId, kind, children, renderRing, renderCall }) {
  const { joined, ring } = useOpenPageEntry({ deviceId, kind });
  const page = typeof children === 'function' ? children({ active: Boolean(joined), ringing: Boolean(ring) }) : children;
  return <CallHostProvider>{page}{ring && renderRing?.(ring)}{joined && renderCall(joined)}</CallHostProvider>;
}
