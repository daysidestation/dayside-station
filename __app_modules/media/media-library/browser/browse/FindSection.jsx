// browse/FindSection.jsx
// Find (job 4): the library's main areas as words, grouped by kind (films and
// video, music, books), from the media config's search scopes
// (browse/findAreas.js). Search itself stays in the header; an area opens in
// Browse, or the search narrowed to it. Each kind is one line: its sign, then
// its areas; Everything in the catalog closes the list. The household's favourites
// follow (HomeView passes them as children).
import { SectionSlot } from '../shared/SectionSlot.jsx';
import { Skeleton, SkeletonText } from '@/lib/ui/Skeleton.jsx';
import React, { useContext } from 'react';
import { Title } from '@mantine/core';
import { PlainButton } from "../shared/PlainButton.jsx";
import { IconBook, IconFolder, IconMovie, IconMusic, IconPhoto, IconLayoutGrid } from '@tabler/icons-react';
import { useNav } from "../shell/NavProvider.jsx";
import { SearchLauncherContext } from "../shell/SearchLauncherContext.js";
import mediaLog from "../logging/mediaLog.js";

const ICONS = { video: IconMovie, music: IconMusic, book: IconBook, books: IconBook, photo: IconPhoto };
const KIND_NAMES = { video: 'Video', music: 'Music', book: 'Books', books: 'Books', photo: 'Photos' };

/** Pure: the areas in their given order, gathered into one line per kind. */
export function areaLines(areas) {
  const lines = [];
  areas.forEach((area, position) => {
    const kind = area.icon === 'books' ? 'book' : (area.icon ?? 'other');
    let line = lines.find((l) => l.kind === kind);
    if (!line) { line = { kind, areas: [] }; lines.push(line); }
    line.areas.push({ area, position });
  });
  return lines;
}

/** The lines of areas before they are known: films and video, music, books. */
export function FindShape() {
  return (
    <ul className="home-find-areas" aria-hidden="true">
      {[['4em', '5em', '3em'], ['4em', '6em'], ['3em', '6em']].map((words, i) => (
        <li key={i} className="home-find-line">
          <span className="home-find-kind"><Skeleton circle height="1.25rem" /></span>
          <span className="home-find-words">{words.map((width, at) => <span key={at} className="home-find-area"><SkeletonText width={width} /></span>)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * @param {Object} props
 * @param {Array<{key, label, icon, action}>} props.areas
 * @param {React.ReactNode} [props.children] - what follows the areas (favourites)
 */
export function FindSection({ areas, resource = { data: areas }, children = null }) {
  const { push, goToArea } = useNav();
  const launcher = useContext(SearchLauncherContext);
  const open = (area, position) => {
    mediaLog.homeFindOpened({ area: area.key, kind: area.action.kind, position });
    if (area.action.kind === 'browse') push('browse', { path: area.action.path, label: area.action.label });
    else if (launcher?.openSearchIn) launcher.openSearchIn(area.action.scopeKey);
    else goToArea('catalog');
  };
  return (
    <section className="home-row home-row--find home-area--find" data-testid="home-row-find" aria-labelledby="home-find-heading">
      <div className="home-row-head">
        <Title order={2} className="home-row-title" id="home-find-heading">Find</Title>
      </div>
      <SectionSlot name="Find" resource={resource} placeholder={FindShape} header={null}>
      <ul className="home-find-areas">
        {areaLines(areas).map((line) => {
          const Icon = ICONS[line.kind] ?? IconFolder;
          return (
            <li key={line.kind} className="home-find-line">
              <span className="home-find-kind" role="img" aria-label={KIND_NAMES[line.kind] ?? 'Other'}><Icon size={20} stroke={1.6} aria-hidden /></span>
              <span className="home-find-words">
                {line.areas.map(({ area, position }) => (
                  <PlainButton key={area.key} className="home-find-area" data-testid={`home-find-${area.key}`} onClick={() => open(area, position)}>
                    {area.label}
                  </PlainButton>
                ))}
              </span>
            </li>
          );
        })}
      </ul>
      </SectionSlot>
      {/* The way to the whole catalog waits for nothing. */}
      <ul className="home-find-areas">
        <li className="home-find-line">
          <span className="home-find-kind" aria-hidden><IconLayoutGrid size={20} stroke={1.6} /></span>
          <span className="home-find-words">
            <PlainButton className="home-find-area home-find-area--all" data-testid="home-browse"
              onClick={() => { mediaLog.homeFindOpened({ area: 'browse', kind: 'browse', position: areas.length }); goToArea('catalog'); }}>
              Everything in the catalog
            </PlainButton>
          </span>
        </li>
      </ul>
      {children}
    </section>
  );
}

export default FindSection;
