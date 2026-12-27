export function tabPath(layout, id) {
  return id === layout.home ? '/health' : '/health/t/' + id;
}

export function tabWith(layout, type) {
  return layout.tabs.find(tab => Object.values(tab.tiles).some(tile => tile.type === type));
}

export function diaryPath(layout) {
  const log = tabWith(layout, 'mealLog');
  return log ? tabPath(layout, log.id) : '/health/diary';
}

export function hasCapture(search) {
  const params = new URLSearchParams(search);
  return Boolean(params.get('mealLog')) || ['barcode', 'status'].includes(params.get('capture'));
}

export function resolveDestination(layout, pathname, search = '') {
  const path = pathname.replace(/\/+$/, '');
  const tab = (tabId, detail = null, coach = false) =>
    ({ tabId, path: tabPath(layout, tabId) + search, detail, coach });
  const outside = (detail, href = path) => ({ tabId: layout.home, path: href + search, detail, coach: false });
  switch (path) {
    case '/health/settings': return outside('settings');
    case '/health/auditor': return outside('auditor');
    case '/health/diary': return outside('diary');
    case '/health/coach': return tab(layout.home, null, true);
    case '/health/medical': {
      const readings = tabWith(layout, 'medicalReadings');
      return readings ? tab(readings.id) : outside('medical');
    }
    case '/health/progress': {
      const history = tabWith(layout, 'balanceHistory');
      if (history) return tab(history.id);
      const deficit = tabWith(layout, 'deficit');
      return deficit ? tab(deficit.id, 'balance') : outside('progress');
    }
  }
  if (hasCapture(search)) {
    const log = tabWith(layout, 'mealLog');
    return log ? tab(log.id) : outside('diary', '/health/diary');
  }
  const match = layout.tabs.find(candidate => path === '/health/t/' + candidate.id);
  return tab(match?.id ?? layout.home);
}
