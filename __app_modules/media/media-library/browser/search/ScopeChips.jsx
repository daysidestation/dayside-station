import { SkeletonText } from '@/lib/ui';
import { WaitSlot } from '../shared/waits.jsx';
// frontend/src/modules/Media/search/ScopeChips.jsx
// Filters of the search: which kind of thing it looks for (All, Films, Music…).
// They belong to an open search and are shown only with it: as the first row of
// the header search's list (MediaContentSearch, wrapping there), and in the
// phone's full-screen search (SearchMode, one row that scrolls sideways).
//
// No props: everything comes from useSearchContext(), so both places mount the
// same component.
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { IconChevronDown, IconRefresh } from '@tabler/icons-react';
import { useSearchContext } from "./useSearchContext.js";
import getLogger from "../../../../../frontend/src/lib/logging/Logger.js";
import { Button } from '@/lib/ui/Button.jsx';
import { refusalOf } from '../shared/refusal.js';

/** The filters before they are known. */
export function ScopeChipsShape() {
  return (
    <div className="media-scope-chip-row" aria-hidden="true">
      {['1.5em', '3em', '3em', '3.5em', '3em', '4em'].map((width, i) => <span key={i} className="media-scope-chip"><SkeletonText width={width} /></span>)}
    </div>
  );
}

export function ScopeChips() {
  const { scopes, currentScopeKey, scopesLoading, scopeError, retryScopes, setScopeKey } = useSearchContext();
  const log = useMemo(() => getLogger().child({ component: 'scope-chips' }), []);

  const rowId = useId();

  // The group that holds the chosen filter is open however that filter was
  // chosen (here, or by a recent search), and stays open while it holds it:
  // the chosen filter is always in sight. One more can be opened beside it.
  const ownerKey = scopes.find((s) => s.children?.some((c) => c.key === currentScopeKey))?.key ?? null;
  const [expandedKey, setExpandedKey] = useState(ownerKey);
  const isOpen = (scope) => scope.children?.length > 0 && (scope.key === expandedKey || scope.key === ownerKey);

  // On a phone the row scrolls sideways: keep the chosen scope in sight,
  // so a narrowed search always shows what it is narrowed to (2026-12-02).
  const rootRef = useRef(null);
  const firstRenderRef = useRef(true);
  useEffect(() => {
    if (firstRenderRef.current) { firstRenderRef.current = false; return; }
    const chip = [...(rootRef.current?.querySelectorAll('.media-scope-chip[aria-pressed="true"]') ?? [])][0];
    chip?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [currentScopeKey]);

  const selectScope = (scope) => {
    setScopeKey(scope.key);
    log.info('search.scope_selected', { scopeKey: scope.key, viaFallback: false });
  };

  const retryScopeConfig = () => {
    log.info('search.scope_config_retry');
    retryScopes();
  };

  const handleTopLevelClick = (scope) => {
    const hasChildren = Array.isArray(scope.children) && scope.children.length > 0;
    if (hasChildren) {
      setExpandedKey((prev) => (prev === scope.key ? null : scope.key));
      // A grouping-only parent (no params of its own — e.g. "Music" over
      // Library/Hymns/Ambient) isn't a searchable scope by itself; tapping
      // it only reveals its children. A parent that DOES carry params (per
      // search-scopes.md, "the whole category searchable in addition to
      // its leaves") is selectable too, same as any leaf.
      if (scope.params == null) return;
    }
    selectScope(scope);
  };

  return (
    <div className="media-scope-chips" data-testid="scope-chips" ref={rootRef}>
      {scopesLoading && !scopes.length ? <WaitSlot componentId="ScopeChips" regionId="ScopeChips" name="the filters" outcome="loading" placeholder={ScopeChipsShape} onRetry={retryScopeConfig} /> : <div className="media-scope-chip-row" role="group" aria-label="Search scope">
        {scopes.map((scope) => (
          <Button bare
            key={scope.key}
            type="button"
            className="media-scope-chip"
            data-testid={`scope-chip-${scope.key}`}
            aria-pressed={scope.children?.length > 0 && scope.params == null
              ? undefined
              : scope.key === currentScopeKey}
            aria-expanded={scope.children?.length > 0 ? isOpen(scope) : undefined}
            // A press keeps the box's focus: losing it would close the search.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => handleTopLevelClick(scope)}
          >
            {scope.label}
            {scope.children?.length > 0 && <IconChevronDown className="media-scope-chip-caret" size={14} stroke={2} aria-hidden />}
          </Button>
        ))}
      </div>}
      {scopes.filter(isOpen).map((group) => (
        <div
          key={group.key}
          className="media-scope-chip-row media-scope-chip-row--children"
          role="group"
          aria-labelledby={`${rowId}-${group.key}`}
        >
          <span id={`${rowId}-${group.key}`} className="media-scope-chip-lead">{group.label}:</span>
          {group.children.map((child) => (
            <Button bare
              key={child.key}
              type="button"
              className="media-scope-chip"
              data-testid={`scope-chip-${child.key}`}
              aria-pressed={child.key === currentScopeKey}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => selectScope(child)}
            >
              {child.label}
            </Button>
          ))}
        </div>
      ))}
      {/* Refused, the results' own line says so. */}
      {scopeError && !refusalOf(scopeError) && (
        <Button bare
          type="button"
          className="media-scope-retry"
          aria-label="Retry loading search scopes"
          title={scopeError.message}
          onMouseDown={(event) => event.preventDefault()}
          onClick={retryScopeConfig}
        >
          <IconRefresh size={16} aria-hidden="true" />
          <span>Scopes unavailable · Retry</span>
        </Button>
      )}
    </div>
  );
}

export default ScopeChips;
