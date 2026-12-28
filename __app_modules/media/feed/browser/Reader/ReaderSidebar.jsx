import { useState, useMemo, useEffect } from 'react';
import { useReaderMenu } from './useReaderMenu.jsx';
import { Button } from '@/lib/ui/Button.jsx';
import { EmptyState } from '@/lib/ui/states.jsx';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';
import { useFeedWorkspace } from '../FeedWorkspaceContext.jsx';
import { safeImage } from "../Scroll/cards/utils.js";

/**
 * Sidebar with collapsible categories and feed filter toggles.
 * @param {Object} props
 * @param {Array} props.feeds - [{id, title, categories: [{id, label}]}]
 * @param {boolean} props.loaded - whether the subscription read succeeded
 * @param {Set} props.activeFeeds - set of selected feed IDs (empty = show all)
 * @param {Function} props.onToggleFeed - (feedId, multiSelect) => void
 * @param {Function} props.onToggleCategory - (feedIds, multiSelect) => void
 * @param {Function} props.onClearFilters - () => void
 */
export default function ReaderSidebar({ feeds, loaded, activeFeeds, onToggleFeed, onToggleCategory, onClearFilters, onShowOnly, onBulk }) {
  const menu = useReaderMenu();
  const bulkActions = (label, feedIds) => ['read', 'unread'].map(action => ({
    label: `Mark all as ${action}…`,
    onSelect: () => onBulk({ label, feedIds, action }),
  }));
  const { sourcePreferences, setSourcePreference } = useFeedWorkspace();
  const [collapsed, setCollapsed] = useState({});
  const [initialized, setInitialized] = useState(false);

  // Collapse all categories once feeds load
  useEffect(() => {
    if (feeds.length > 0 && !initialized) {
      const init = {};
      for (const feed of feeds) {
        const cat = feed.categories?.[0]?.label || 'Uncategorized';
        init[cat] = true;
      }
      setCollapsed(init);
      setInitialized(true);
    }
  }, [feeds, initialized]);

  // Group feeds by category label
  const grouped = useMemo(() => {
    const map = new Map();
    for (const feed of feeds) {
      const catLabel = feed.categories?.[0]?.label || 'Uncategorized';
      if (!map.has(catLabel)) map.set(catLabel, []);
      map.get(catLabel).push(feed);
    }
    // Sort categories alphabetically, Uncategorized last
    return [...map.entries()].sort((a, b) => {
      if (a[0] === 'Uncategorized') return 1;
      if (b[0] === 'Uncategorized') return -1;
      return a[0].localeCompare(b[0]);
    });
  }, [feeds]);

  const toggleCollapse = (cat) => {
    setCollapsed(prev => ({ ...prev, [cat]: !prev[cat] }));
  };

  const handleFeedClick = (feedId) => {
    onToggleFeed(feedId, true);
  };

  const handleCategoryClick = (catFeeds) => {
    const feedIds = catFeeds.map(f => f.id);
    onToggleCategory(feedIds, true);
  };

  const categoryPressState = (catFeeds) => {
    const activeCount = catFeeds.filter(feed => activeFeeds.has(feed.id)).length;
    if (activeCount === 0) return false;
    return activeCount === catFeeds.length ? true : 'mixed';
  };

  return (
    <div className="reader-sidebar">
      {menu.popup}
      <h4 className="reader-sidebar-title">Feeds</h4>
      {/* Present while a filter is set even before the feeds arrive, so the
          way back to everything never drops out of the Tab order. */}
      {(feeds.length > 0 || activeFeeds.size > 0) && (
        <Button bare
          type="button"
          className={`reader-view-all ${activeFeeds.size === 0 ? 'active' : ''}`}
          onClick={onClearFilters}
          {...menu.bind([
            { title: 'All feeds' },
            { label: 'Show all feeds', onSelect: onClearFilters },
            { label: 'Expand all categories', onSelect: () => setCollapsed({}) },
            { label: 'Collapse all categories', onSelect: () => setCollapsed(Object.fromEntries(grouped.map(([name]) => [name, true]))) },
            'divider', ...bulkActions('All feeds', []),
          ])}
          aria-pressed={activeFeeds.size === 0}
        >
          All feeds{feeds.length > 0 && <span className="reader-count" aria-hidden="true">{feeds.length}</span>}
        </Button>
      )}
      {grouped.map(([category, catFeeds]) => {
        const pressed = categoryPressState(catFeeds);
        const ids = catFeeds.map(feed => feed.id);
        return (
          <div key={category} className="reader-category">
            <div className={`reader-category-header ${pressed === true ? 'active' : ''}`} {...menu.bind([
              { title: category },
              { label: 'Show only this category', onSelect: () => onShowOnly(ids) },
              { label: collapsed[category] ? 'Expand category' : 'Collapse category', onSelect: () => toggleCollapse(category) },
              'divider', ...bulkActions(category, ids),
            ])}>
              <Button bare
                type="button"
                className={`reader-category-arrow ${collapsed[category] ? 'collapsed' : ''}`}
                onClick={() => toggleCollapse(category)}
                aria-expanded={!collapsed[category]}
                aria-label={`${collapsed[category] ? 'Expand' : 'Collapse'} ${category}`}
              ><UiIcon name="chevronDown" className="reader-chevron" size={14} stroke={2} /></Button>
              <Button bare
                type="button"
                className="reader-category-label"
                onClick={() => handleCategoryClick(catFeeds)}
                aria-pressed={pressed}
              >{category}<span className="reader-count" aria-hidden="true">{catFeeds.length}</span></Button>
            </div>
            {!collapsed[category] && catFeeds.map(feed => {
              const preference = 'reader:' + feed.id;
              const starred = sourcePreferences?.[preference] === 'more';
              const toggleStar = () => setSourcePreference(preference, starred ? 'normal' : 'more').catch(() => {});
              return <div className="reader-subscription" key={feed.id} {...menu.bind([
                { label: 'Show only this feed', onSelect: () => onShowOnly([feed.id]) },
                { label: starred ? 'Remove priority' : 'Prioritize for 7 days', onSelect: toggleStar },
                'divider', ...bulkActions(feed.title, [feed.id]),
              ])}>
                <Button bare
                  className={`reader-feed-item ${activeFeeds.has(feed.id) ? 'active' : ''}`}
                  onClick={() => handleFeedClick(feed.id)}
                  aria-pressed={activeFeeds.has(feed.id)}
                >
                  {safeImage(feed.iconUrl)
                    ? <img className="reader-feed-icon" src={safeImage(feed.iconUrl)} alt="" width="14" height="14" loading="lazy" />
                    : <span className="reader-feed-icon" aria-hidden="true" />}
                  <span className="reader-feed-title">{feed.title}</span>
                </Button>
                <Button bare className="reader-star" aria-pressed={starred}
                  aria-label={`Prioritize ${feed.title}`}
                  title="Starred publications stay eligible for daily picks for 7 days instead of 3."
                  onClick={toggleStar}
                ><UiIcon name={starred ? 'starFilled' : 'star'} size={16} /></Button>
              </div>;
            })}
          </div>
        );
      })}
      {loaded && feeds.length === 0 && (
        <EmptyState title="No feeds found" />
      )}
    </div>
  );
}
