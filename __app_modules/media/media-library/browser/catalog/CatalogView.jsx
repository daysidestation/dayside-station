// catalog/CatalogView.jsx
// The Catalog (/library/catalog): everything the house has, by kind, each shelf with how
// much it holds, in the order the household set (`GET /api/v1/library`, library.md). Rows
// and not pictures: the page is read, not looked through. Favourites leads the
// household's own lists, and the last line leads to the sources no shelf names. What was
// here on the last visit is drawn at once and read again behind it (shelfSummaries.js).
import React, { useEffect, useMemo, useRef } from 'react';
import {
  IconBook2, IconBookmark, IconBooks, IconCalendarEvent, IconChevronRight, IconDeviceTv, IconHeadphones, IconHeart, IconMicrophone,
  IconMovie, IconMusic, IconPhoto, IconPlaylist, IconSchool, IconStack2, IconStretching, IconVideo,
} from '@tabler/icons-react';
import { ReadSlot } from '../shared/ReadSlot.jsx';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { Skeleton, SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { useNav } from '../shell/NavProvider.jsx';
import { AREA_LABEL } from '../shell/navContext.js';
import { PlainButton } from '../shared/PlainButton.jsx';
import { OTHER_SOURCES_PATH } from '../browse/shelfModel.js';
import { contentIdFromPath, pathFor } from '../browse/browseHeaderModel.js';
import { prefetchBrowse, prefetchShelf } from '../browse/prefetchBrowse.js';
import { useShelfRows, useShelvesReader } from '../browse/shelfSummaries.js';
import mediaLog from '../logging/mediaLog.js';
import { OVERVIEW_URL } from './overview.js';
import './CatalogView.scss';

const KIND_ICONS = {
  film: IconMovie, show: IconDeviceTv, clip: IconVideo, music: IconMusic, songs: IconMicrophone, hymns: IconMicrophone, book: IconHeadphones,
  poems: IconBook2, scripture: IconBook2, talks: IconMicrophone, course: IconSchool, sessions: IconStretching, collection: IconStack2,
};
// A shelf of no one kind goes by what it is made of.
const SOURCE_ICONS = [
  [/^plex:playlists$/, IconPlaylist], [/^program:/, IconCalendarEvent], [/^watchlist:/, IconBookmark],
  [/^komga:/, IconBooks], [/^(immich|familyphotos):/, IconPhoto], [/^singalong:/, IconMicrophone], [/^(readalong|text):/, IconBook2], [/^abs:/, IconHeadphones],
];
const iconOf = ({ kind, from }) => KIND_ICONS[kind] ?? SOURCE_ICONS.find(([source]) => source.test(from[0] ?? ''))?.[1] ?? IconStack2;

const HOUSEHOLD_LIST = /^(plex:playlists|program:|watchlist:|menu:)/;
const FAVOURITES = Object.freeze({ key: 'favourites', title: 'Favourites', Icon: IconHeart });
const OTHER_SOURCES = 'other-sources';
const UP = Object.freeze([{ path: '', label: AREA_LABEL.catalog }]);

/** The groups as shown: Favourites leads the household's own lists, which have a group whether or not it made any. */
function withFavourites(groups) {
  const isLists = ({ shelves }) => shelves.some(({ from }) => HOUSEHOLD_LIST.test(from[0] ?? ''));
  const at = groups.findIndex(isLists);
  if (at < 0) return [{ title: 'Your lists', shelves: [FAVOURITES] }, ...groups];
  return groups.map((group, index) => (index === at ? { ...group, shelves: [FAVOURITES, ...group.shelves] } : group));
}

// How many shelves a household's groups usually have.
const USUAL = [4, 6, 8, 4, 3];
const NAME_WIDTHS = ['5em', '6em', '8em', '4em', '7em'];
const Rows = ({ children }) => <div className="catalog-groups">{children}</div>;

function CatalogShape() {
  return (
    <Rows>
      {USUAL.map((count, group) => (
        <div key={group} className="catalog-group">
          <div className="catalog-group__title"><SkeletonText width="4em" /></div>
          <ul>
            {Array.from({ length: count }, (_, at) => (
              <li key={at}>
                <div className="catalog-row">
                  <Skeleton height="1.25rem" width="1.25rem" radius="sm" />
                  <span className="catalog-row__name"><SkeletonText width={NAME_WIDTHS[(group + at) % NAME_WIDTHS.length]} /></span>
                  <span className="catalog-row__count"><SkeletonText width="3ch" /></span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </Rows>
  );
}

function ShelfRow({ shelf, onOpen, onReach }) {
  const Icon = shelf.Icon ?? iconOf(shelf);
  return (
    <PlainButton className="catalog-row" data-testid={`catalog-shelf-${shelf.key}`} data-catalog-key={shelf.key}
      onClick={() => onOpen(shelf)} onPointerEnter={() => onReach(shelf)} onFocus={() => onReach(shelf)}>
      <Icon size={20} stroke={1.6} aria-hidden />
      <span className="catalog-row__name">{shelf.title}</span>
      {Number.isInteger(shelf.count) && <>{' '}<span className="catalog-row__count">{shelf.count.toLocaleString('en-US')}</span></>}
    </PlainButton>
  );
}

function Page({ focusedId }) {
  const { push } = useNav();
  const overview = useShelfRows(OVERVIEW_URL);
  const groups = useMemo(() => (overview.data ? withFavourites(overview.data.groups) : null), [overview.data]);
  const root = useRef(null);
  const restored = useRef(false);
  useEffect(() => {
    if (!focusedId || restored.current || !groups) return;
    restored.current = true;
    root.current?.querySelector(`[data-catalog-key="${CSS.escape(focusedId)}"]`)?.focus({ preventScroll: true });
  }, [focusedId, groups]);

  const go = (key, view, params) => {
    mediaLog.catalogOpened({ key });
    push(view, params, { currentPatch: { focusedId: key } });
  };
  const open = ({ key, title, opens }) => {
    if (key === FAVOURITES.key) go(key, 'favourites', {});
    else if (opens) go(key, 'catalog', { path: pathFor(opens), label: title, breadcrumbs: UP });
    else go(key, 'catalog', { shelf: key, label: title });
  };
  const reach = ({ key, opens }) => {
    if (opens) prefetchBrowse(contentIdFromPath(pathFor(opens)));
    else if (key !== FAVOURITES.key) prefetchShelf(key);
  };

  return (
    <div className="catalog-view" data-testid="catalog-view" ref={root}>
      <h1 className="catalog-view__title">{AREA_LABEL.catalog}</h1>
      <h2 className="catalog-view__all">Everything we have</h2>
      <ReadSlot componentId="CatalogView.Page" regionId="Catalog" name="the catalog" refusal={overview.refusal} data-testid="catalog-list" placeholder={CatalogShape} onRetry={overview.reload} refreshFailed={overview.refreshFailed}
        outcome={dataOutcome({ data: groups, loading: !overview.settled, error: overview.error })}>
        <Rows>
          {(groups ?? []).map(({ title, shelves }) => (
            <section key={title} className="catalog-group" aria-label={title}>
              <h3 className="catalog-group__title">{title}</h3>
              <ul>
                {shelves.map((shelf) => <li key={shelf.key}><ShelfRow shelf={shelf} onOpen={open} onReach={reach} /></li>)}
              </ul>
            </section>
          ))}
        </Rows>
      </ReadSlot>
      {/* The household's own list needs none of the shelves: it stays when they cannot be read. */}
      {overview.error && <div className="catalog-alone"><ShelfRow shelf={FAVOURITES} onOpen={open} onReach={reach} /></div>}
      <PlainButton className="catalog-row catalog-row--other" data-testid="catalog-other-sources" data-catalog-key={OTHER_SOURCES}
        onClick={() => go(OTHER_SOURCES, 'catalog', { path: OTHER_SOURCES_PATH, label: 'Other sources', breadcrumbs: UP })}>
        <span className="catalog-row__name">Other sources</span><IconChevronRight size={16} aria-hidden />
      </PlainButton>
    </div>
  );
}

/** Another reader gets a page of their own, with nothing of the last one's in it. `focusedId`: the row Back returns to. */
export function CatalogView({ focusedId = null }) {
  return <Page key={useShelvesReader()} focusedId={focusedId} />;
}

export default CatalogView;
