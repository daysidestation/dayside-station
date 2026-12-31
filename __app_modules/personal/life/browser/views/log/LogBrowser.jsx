import { useId, useState, useMemo } from 'react';
import { Button, UiIcon } from '@/lib/ui';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import './Log.scss';
import { useLocation, useNavigate } from 'react-router-dom';
import { localDateKey } from '@/lib/calendarDay.js';
import { useLifeUsername } from '../../hooks/useLifeUser.js';
import { ScopeSelector } from "./shared/ScopeSelector.jsx";
import { CategoryFilter } from "./shared/CategoryFilter.jsx";
import { LogDayDetail } from "./LogDayDetail.jsx";
import { LogWeekView } from "./LogWeekView.jsx";
import { LogPeriodView } from './LogPeriodView.jsx';

const NO_CATEGORIES = [];

export function readLogVisit(location, owner) {
  const savedView = location.state?.logView;
  const ownView = savedView?.owner === owner ? savedView : undefined;
  return {
    // React Router assigns a new key on replace. Keep the initial visit key.
    visitKey: savedView?.visitKey ?? location.key,
    scope: ownView?.scope ?? 'week',
    categories: ownView?.categories ?? NO_CATEGORIES,
    date: ownView?.date,
  };
}

/**
 * Main log browser with scope switching and category filtering.
 * Renders the appropriate view based on the selected scope.
 */
export function LogBrowser({ username }) {
  const { enabled } = useLifeFeatures();
  const location = useLocation();
  const navigate = useNavigate();
  const currentMember = useLifeUsername();
  const owner = username ?? currentMember;
  const { visitKey, scope, categories: savedCategories, date } = readLogVisit(location, owner);
  const categories = useMemo(() => enabled('journal')
    ? savedCategories : savedCategories.filter(c => c !== 'journal'), [enabled, savedCategories]);
  const filterId = useId();
  const [showFilters, setShowFilters] = useState(() => categories.length > 0);
  const [initialDate] = useState(localDateKey);
  const selectedDate = date ?? initialDate;

  const updateView = (nextScope, nextCategories, end = selectedDate) => {
    const { pathname, search, hash, state } = location;
    navigate({ pathname, search, hash }, {
      replace: true,
      state: { ...state, logView: { visitKey, owner, scope: nextScope, categories: nextCategories, date: end } },
    });
  };

  const viewProps = useMemo(() => ({
    username,
    end: selectedDate,
    categories: categories.length > 0 ? categories : undefined,
  }), [username, selectedDate, categories]);

  return (
    <section className="life-log">
      <div className="life-rule">
        <div className="life-log-tools life-log-period">
          <ScopeSelector value={scope} onChange={nextScope => updateView(nextScope, categories)} />
          <label><span aria-hidden>{scope === 'day' ? 'On' : 'Ending'}</span>
            <input aria-label={scope === 'day' ? 'On' : 'Ending'} className="ds-input" type="date" value={selectedDate}
              onChange={event => event.target.value && updateView(scope, categories, event.target.value)} />
          </label>
          <Button variant="plain" density="compact" aria-expanded={showFilters} aria-controls={filterId}
            onClick={() => setShowFilters(open => !open)}>
            <UiIcon name="settings" /> Filters{categories.length > 0 && ' (' + categories.length + ')'}
          </Button>
          {!showFilters && categories.length > 0 && <Button variant="plain" density="compact"
            onClick={() => updateView(scope, [])}>Clear filters</Button>}
        </div>
        <div id={filterId} hidden={!showFilters}>
          <CategoryFilter selected={categories} journal={enabled('journal')} onChange={nextCategories => updateView(scope, nextCategories)} />
        </div>
      </div>

      {scope === 'day' && <LogDayDetail date={selectedDate} {...viewProps} />}
      {scope === 'week' && <LogWeekView {...viewProps} />}
      {scope !== 'day' && scope !== 'week' && <LogPeriodView scope={scope} {...viewProps} />}
    </section>
  );
}
