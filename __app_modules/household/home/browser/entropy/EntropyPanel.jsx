import React, { useCallback, useContext, useEffect, useLayoutEffect, useState } from 'react';
import { subscribeToken } from '#frontend/lib/auth.js';
import { useRefreshableRead } from '#frontend/lib/hooks/useRefreshableRead.js';
import { AccessSessionContext, scopedSessionKey } from '#frontend/modules/Auth/useAccessSession.js';
import { PublicAuthContext } from '#frontend/modules/Auth/PublicAuthContext.jsx';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { dataOutcome } from '#frontend/lib/ui/dataOutcome.js';
import { daysideApiResponse } from "../../../../../frontend/src/lib/api.mjs";
import { StateMessage } from "../../../../../frontend/src/lib/ui/states.jsx";
import { SkeletonText } from "../../../../../frontend/src/lib/ui/Skeleton.jsx";
import "./EntropyPanel.scss";

const LIKELY_ITEMS = 9;

/** A square grid of tiles, each an icon over its number of days. */
export function EntropyShape() {
  return (
    <div className="entropy-panel" aria-hidden="true">
      <div className="entropy-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        {Array.from({ length: LIKELY_ITEMS }, (_, i) => (
          <div key={i} className="entropy-item entropy-item--pending">
            <div className="item-icon"><SkeletonText /></div>
            <div className="item-value"><SkeletonText /></div>
          </div>
        ))}
      </div>
    </div>
  );
}

function EntropyPanel() {
  const session = useContext(AccessSessionContext);
  const owner = useContext(PublicAuthContext)?.owner;
  const [revision, setRevision] = useState(0);
  // Cookie-only sign-ins also notify subscribers, even when no token changed.
  useLayoutEffect(() => subscribeToken(() => setRevision(n => n + 1)), []);
  return <Reminders key={JSON.stringify([owner, session && scopedSessionKey(session), revision])} />;
}

function Reminders() {
  const [{ data, loading, error }, setResult] = useState({ loading: true });
  const read = useCallback(async (isCurrent, signal) => {
    setResult(last => ({ data: last.data, loading: true }));
    try {
      const response = await daysideApiResponse('/api/v1/home/entropy', { signal });
      if (!isCurrent()) return;
      const source = response.headers.get('X-Entropy-Source');
      if (response.status === 401 || response.status === 403 || source === 'unavailable') {
        setResult({ error: 'refused' });
        return;
      }
      if (!response.ok) throw new Error();
      const { items } = await response.json();
      if (!Array.isArray(items)) throw new Error();
      if (!isCurrent()) return;
      // Older servers return populated reports, but an empty one is ambiguous.
      setResult(items.length || source === 'personal' ? { data: items } : { error: 'refused' });
    } catch {
      if (isCurrent()) setResult(last => ({ data: last.data, error: 'failed' }));
    }
  }, []);
  const { reload } = useRefreshableRead(read);
  useEffect(() => {
    void reload();
    const interval = setInterval(reload, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [reload]);

  return (
    <DataSlot componentId="EntropyPanel" regionId="reminders" name="reminders"
      className="entropy-slot" outcome={dataOutcome({ data, loading, error })}
      placeholder={EntropyShape} onRetry={reload}
      refreshing={loading && data != null} refreshFailed={Boolean(error && data != null)}
      refused={error === 'refused' ? <span>Sign in with a personal account to see reminders.</span> : null}
      empty={<StateMessage role="status" title="No reminders are set up"
        detail="This panel shows how long it has been since each habit." />}>
      <ReminderGrid items={data} />
    </DataSlot>
  );
}

function ReminderGrid({ items }) {
  // Sort items by weight (descending), then by id as fallback
  const sortedItems = [...items].sort((a, b) => {
    const weightA = a.weight ?? 0;
    const weightB = b.weight ?? 0;
    if (weightB !== weightA) return weightB - weightA;
    return (a.id || '').localeCompare(b.id || '');
  });

  // Calculate grid dimensions to be as square as possible
  const numItems = sortedItems.length;
  const cols = Math.ceil(Math.sqrt(numItems));

  return (
    <div className="entropy-panel">
      <div className="entropy-grid" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
        {sortedItems.map(item => {
          const isSvg = item.icon && item.icon.endsWith('.svg');
          const content = (
            <>
              <div className="item-icon">
                {isSvg ? (
                  <img
                    src={`/api/v1/static/entropy/${item.icon}`}
                    alt={item.name}
                    style={{ width: '1.2em', height: '1.2em', display: 'block' }}
                  />
                ) : (
                  item.icon
                )}
              </div>
              <div className="item-value">{item.value === 0 ? '☀' : item.value}</div>
            </>
          );


          if (item.url) {
            return (
              <a 
                key={item.id} 
                href={item.url} 
                target="_blank" 
                rel="noopener noreferrer"
                className={`entropy-item status-${item.status}`} 
                title={item.label}
              >
                {content}
              </a>
            );
          }

          return (
            <div key={item.id} className={`entropy-item status-${item.status}`} title={item.label}>
              {content}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default EntropyPanel;
