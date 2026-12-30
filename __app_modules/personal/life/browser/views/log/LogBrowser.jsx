import { useState, useMemo } from 'react';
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
        <div className="life-log-tools">
          <ScopeSelector value={scope} onChange={nextScope => updateView(nextScope, categories)} />
          <label>{scope === 'day' ? 'On' : 'Ending'}
            <input className="ds-input" type="date" value={selectedDate}
              onChange={event => event.target.value && updateView(scope, categories, event.target.value)} />
          </label>
        </div>
        <CategoryFilter selected={categories} journal={enabled('journal')} onChange={nextCategories => updateView(scope, nextCategories)} />
      </div>

      {scope === 'day' && <LogDayDetail date={selectedDate} {...viewProps} />}
      {scope === 'week' && <LogWeekView {...viewProps} />}
      {scope !== 'day' && scope !== 'week' && <LogPeriodView scope={scope} {...viewProps} />}
    </section>
  );
}
