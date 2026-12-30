// The header of a person, show, season, album or collection page (owner
// report 2026-11-27: "i dont see the artist/author image or bio"; jellyfin
// study rec 1–3, owner-approved 2026-11-27). Picture, name, the parent as a
// link, one muted facts line, the summary clamped with More (3 lines on the
// Mac, 2 on a phone, where it sits below the buttons), and the info view's own
// row of play controls (ItemActionRow: one Play control with its ▾ list, and
// More ⋯) — never a row of long text buttons.
// Its words come from browseHeaderModel.js.
import React, { useEffect } from 'react';
import { Image, Text, Title } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { ArtFrame } from "../shared/ArtFrame.jsx";
import { ItemActionRow } from "./ItemActionRow.jsx";
import { GoToLinks, ClampedSummary } from "./HeaderParts.jsx";
import { goToOf, headerArt, headerFacts, headerShape } from "./browseHeaderModel.js";
import { kindLabel } from "../../../../../__capabilities/content-catalog/browser/kind-labels.mjs";
import mediaLog from "../logging/mediaLog.js";

// Browse keeps the ids its header had before (live specs drive them).
const BROWSE_TEST_IDS = Object.freeze({
  row: 'browse-dispatch-actions', play: 'browse-dispatch-play', choose: 'browse-dispatch-play-choose', shuffleSwitch: 'browse-dispatch-shuffle-switch',
  more: 'browse-dispatch-more', moreMenu: 'browse-dispatch-more-menu',
  menu: { shuffle: 'browse-dispatch-shuffle', add: 'browse-dispatch-queue', fromStart: 'browse-dispatch-from-start' },
});

export function BrowseHeader({
  item, contentId, itemCount = null, durationSeconds = null, unwatched = null, onOpenParent, onPrefetchParent = null, playRef = null, summary: summaryOverride,
  shownLinks = [], infoPending = false, titled = true,
}) {
  const phone = useMediaQuery('(max-width: 480px)') ?? false;
  const facts = headerFacts(item, { itemCount, durationSeconds, unwatched });
  const kind = kindLabel(item);
  const art = headerArt(item);
  // The parent chip is always here; another container only where the breadcrumb lacks it.
  const { links, person } = goToOf(item, shownLinks);
  const summary = summaryOverride !== undefined ? summaryOverride : (item?.description || item?.metadata?.summary || null);
  useEffect(() => {
    if (!contentId) return;
    mediaLog.browseHeaderShown({ contentId, kind, hasArt: !!art, hasSummary: !!summary, hasParent: links.length > 0 });
    // Once per page and kind: the facts settle as the list total arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentId, kind]);
  const pictureShape = headerShape(item);
  const summaryBlock = summary
    ? <ClampedSummary key={phone ? 'phone' : 'mac'} text={summary} lines={phone ? 2 : 3} testId="browse-header-summary" contentId={contentId} />
    : null;
  const row = <ItemActionRow item={item} contentId={contentId} collection testIds={BROWSE_TEST_IDS} surface="browse" playRef={playRef} infoPending={infoPending} />;
  // A source's own page has its title line above (BrowseView): the header is the row of controls alone.
  if (!titled) {
    return (
      <header className="browse-header browse-header--bare" data-testid="browse-dispatch-header" data-kind={kind ?? undefined}>
        <div className="browse-header__body">{row}</div>
      </header>
    );
  }
  return (
    <header className="browse-header" data-testid="browse-dispatch-header" data-kind={kind ?? undefined}>
      {/* A person's face fills a circle; anything else is a cover, whole. */}
      {art && (pictureShape === 'round'
        ? <Image src={art} alt="" className="browse-header__art browse-header__art--round" data-testid="browse-header-art" fit="cover" />
        : <ArtFrame alone item={{ ...item, thumbnail: art }} iconSize={48} className="browse-header__art" testId="browse-header-art" />)}
      <div className="browse-header__top">
        <Title order={1} className="browse-header__title" data-testid="browse-header-title">{item?.title}</Title>
        <GoToLinks links={links} person={person} testId="browse-header" onOpen={(to) => onOpenParent?.(to)} onPrefetch={onPrefetchParent} />
        {facts.length > 0 && <Text size="sm" c="dimmed" data-testid="browse-header-facts">{facts.join(' · ')}</Text>}
      </div>
      <div className="browse-header__body">
        {phone ? <>{row}{summaryBlock}</> : <>{summaryBlock}{row}</>}
      </div>
    </header>
  );
}

export default BrowseHeader;
