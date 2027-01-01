// browse/HomeTile.jsx
// One item on the start page and in a section opened whole. Two layouts of
// the same parts (`layout`):
//   - `lead`: the section's likeliest item. A large picture, what it belongs
//     to (`context`, small, over the title), the title, ONE muted meta line, then the page's one filled button, which says where it
//     plays ("Play here", "Play on Office Screen"), and ⋯.
//   - `row`: every other item. A small picture at the start, the title and meta
//     beside it, then a plain ▶ and ⋯ at the row's end. `quick` puts one
//     named action in ▶'s place (the empty Favourites page's Add).
// The art and the title OPEN the item (a look); ▶ is the one deliberate play,
// and its accessible name says where it plays ("Play Sonic on Office Screen").
// A right-click or a long press on ▶ opens the destination list for that one
// play (search/PlayChoice.jsx).
// The picture is an CoverArt (shared/CoverArt.jsx): a lead's has the item's own
// shape, a row's the one frame of the list it stands in.
import React, { useEffect } from 'react';
import { Loader } from '@mantine/core';
import { Facts } from "../shared/Facts.jsx";
import { PlainButton } from "../shared/PlainButton.jsx";
import { IconPlayerPlayFilled, IconPlayerPauseFilled, IconCast, IconCheck, IconDeviceRemote } from '@tabler/icons-react';
import { untitled } from "../../../../../__capabilities/content-catalog/browser/kind-labels.mjs";
import { tileName } from "./tilePresentation.js";
import { itemLabels } from "../shared/itemVerbs.js";
import mediaLog from "../logging/mediaLog.js";
import { useUnwatchedCount } from "./unwatchedCounts.js";
import { ItemMenu } from "../household/ItemMenu.jsx";
import { CoverArt, useHeldShape, CoverArtShape } from "../shared/CoverArt.jsx";
import { Skeleton, SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { usePlayingOn, wordsOn } from "../fleet/usePlayingOn.js";
import { useStartingOn } from "../cast/useStartingOn.js";
import { PlayChoice, DISC_HOLD_MS } from "../search/PlayChoice.jsx";

// How long the disc is held before it asks where to play instead of playing.
export { DISC_HOLD_MS };

/** The lead's button in words. "here" stands apart: a phone's narrow column leaves it out whole (Today.scss). */
function LeadWords({ short, sentence, note = null }) {
  // The device does not report: a small line under the words, which then are one line.
  if (note) return <span className="home-tile-play-said"><span className="home-tile-play-words">{sentence}</span><span className="home-tile-play-note">{note}</span></span>;
  if (sentence !== `${short} here`) return <span className="home-tile-play-words">{sentence}</span>;
  return <span className="home-tile-play-words home-tile-play-words--here">{short} <span className="home-tile-play-here"><span>here</span></span></span>;
}

export function HomeTile({
  item, title: titleOverride = null, meta = null, chapter = null, size = 'normal', onPicture, pictureLabel,
  onVerb, favourite, watched = null, removable = false, testId, progress = null,
  editions = null, onEdition = null, continueLabel = null,
  onPlay = null, playLabel = null, playWords = null, playElsewhere = false, onPlayOn = null, playAsks = false,
  layout = 'row', quick = null, context = null, when = null,
}) {
  const title = titleOverride ?? tileName(item) ?? untitled(item);
  // The server leaves out what it cannot name, so this is a fault worth finding.
  const unnamed = !(titleOverride ?? tileName(item));
  const itemId = item?.id ?? null;
  useEffect(() => { if (unnamed) mediaLog.homeTileUntitled({ contentId: itemId }); }, [unnamed, itemId]);
  const pictureName = pictureLabel ?? title;
  const spokenPictureName = Number.isFinite(progress) && progress > 0
    ? `${pictureName}, ${Math.round(progress)}% played`
    : pictureName;
  const shape = useHeldShape(item);
  // Addendum item 5: on a screen now → "On <screen>", the disc pauses (or
  // resumes) it there and the menu opens its controls — never a fresh ▶.
  // Addendum item 6: the disc alone spins while this item's start is in flight.
  const { playingOnFor, press, open } = usePlayingOn();
  const { isStarting } = useStartingOn();
  const on = item?.id ? playingOnFor(item.id) : null;
  const starting = !!item?.id && isStarting(item.id);
  // The screen's play/pause gap speaks here ("Pausing Office…", "Office is
  // still playing"); otherwise where it is on.
  const onLine = on ? (on.cue ?? `On ${on.name}`) : null;
  // Watch marks: a show or season's unwatched count, or ✓ when all of it (or
  // this finished item) is watched.
  const unwatched = useUnwatchedCount(item);
  const allWatched = unwatched ? unwatched.total > 0 && unwatched.unwatched === 0 : watched === true;
  const badge = unwatched && unwatched.unwatched > 0
    ? { text: unwatched.unwatched > 99 ? '99+' : String(unwatched.unwatched), label: `${unwatched.unwatched} unwatched` }
    : allWatched ? { text: null, label: 'Watched' } : null;
  const metaLines = (Array.isArray(meta) ? meta : [meta]).filter(Boolean)
    .filter((line) => !onLine || line !== `Now on ${on.name}`);
  const verb = (k) => (k === 'openScreen' && on ? open(on) : onVerb?.(k));
  const discLabel = on
    ? wordsOn(on, title).label
    : (playLabel ?? itemLabels(item, null, { title }).sentence);
  // The disc plays where it says. A right-click or a long press asks instead:
  // it opens the destination list for this one play and leaves the
  // remembered destination alone. Not offered while the item is on a screen
  // (the disc is that screen's pause) or while a start is in flight.
  const canChoose = !on && !starting && typeof onPlayOn === 'function';
  const onDiscClick = (event) => {
    event.stopPropagation();
    if (on) press(on, item.id); else onPlay();
  };
  const lead = layout === 'lead';
  const glyph = lead ? 18 : 16;
  const play = onPlay && (
    <PlayChoice
      item={item}
      enabled={canChoose}
      asks={playAsks}
      via="tile"
      onPlayOn={(ids) => onPlayOn(ids)}
      onChooseSeveral={typeof onVerb === 'function' ? () => onVerb('playOn') : null}
    >
      <PlainButton
        className={`home-tile-play${on ? ' home-tile-play--on' : ''}`}
        data-testid={`${testId}-play`}
        data-busy={starting || undefined}
        aria-busy={starting || undefined}
        disabled={starting}
        aria-label={discLabel}
        title={discLabel}
        onClick={onDiscClick}
      >
        <span className="home-tile-play-sign" style={lead ? { minWidth: playElsewhere && !on ? glyph + 2 : glyph } : undefined}>{starting
          ? <Loader size={18} color={lead ? 'dark.9' : 'gray'} aria-hidden />
          : on
            ? !on.pauses ? <IconDeviceRemote size={glyph} aria-hidden /> : (on.paused ? <IconPlayerPlayFilled size={glyph} aria-hidden /> : <IconPlayerPauseFilled size={glyph} aria-hidden />)
            : playElsewhere ? <IconCast size={glyph + 2} aria-hidden /> : <IconPlayerPlayFilled size={glyph} aria-hidden />}</span>
        {lead && (on ? <span className="home-tile-play-words">{wordsOn(on, title).text}</span> : <LeadWords {...(playWords ?? itemLabels(item, null))} />)}
      </PlainButton>
    </PlayChoice>
  );
  return (
    <div
      className={`home-tile home-tile--${size} home-tile--${shape} home-tile--as-${layout}`}
      data-testid={testId}
      data-shape={shape}
      data-layout={layout}
    >
      <PlainButton
        className="home-tile-picture"
        data-testid={`${testId}-picture`}
        aria-label={spokenPictureName}
        onClick={onPicture}
      >
        <CoverArt item={item} alone={lead} iconSize={lead ? 48 : 24}>
          {Number.isFinite(progress) && progress > 0 && (
            <span className="home-tile-progress" aria-hidden>
              <span className="home-tile-progress-fill" style={{ width: `${Math.min(100, Math.max(2, progress))}%` }} />
            </span>
          )}
          {badge && (
            <span className="home-tile-badge" data-testid={`${testId}-badge`} role="img" aria-label={badge.label}>
              {badge.text ?? <IconCheck size={14} aria-hidden />}
            </span>
          )}
        </CoverArt>
      </PlainButton>
      <div className="home-tile-head">
        <div className="home-tile-body">
          {/* The title is a second way to the same action; the picture button is
              the keyboard/AT path, so this one stays out of the tab order. */}
          {context && <span className="home-tile-context" data-testid={`${testId}-context`}><Facts line={context} /></span>}
          <span className="home-tile-title" title={title} onClick={onPicture} role="presentation">{title}</span>
          {onLine && <span className="home-tile-line home-tile-line--on" data-testid={`${testId}-on`}>{onLine}</span>}
          {metaLines.map((line, i) => (
            <span key={i} className="home-tile-line" data-testid={`${testId}-line-${i}`}><Facts line={line}>{i === 0 && chapter}</Facts></span>
          ))}
          {when && <span className="home-tile-when" data-testid={`${testId}-when`}>{when}</span>}
        </div>
        {quick ? (
          <PlainButton className="home-tile-quick" data-testid={`${testId}-quick`} aria-label={quick.label} onClick={quick.onClick}>
            {quick.icon ? <quick.icon size={18} stroke={1.6} aria-hidden /> : null}
            {quick.words}
          </PlainButton>
        ) : play}
        <div className="home-tile-more">
          <ItemMenu
            item={item}
            onVerb={verb}
            favourite={favourite}
            watched={watched}
            removable={removable}
            testId={testId}
            editions={editions}
            onEdition={onEdition}
            continueLabel={continueLabel}
            playingOn={on}
          />
        </div>
      </div>
    </div>
  );
}

/** The place of one item before it is known: a row in its list's frame, or a section's lead in `frame`, with `lines` under its name. */
export function TileShape({ lead = false, frame = 'landscape', context = false, lines = 1, at = 0 }) {
  return (
    <div className={`home-tile ${lead ? `home-tile--large home-tile--${frame} home-tile--as-lead` : 'home-tile--normal home-tile--as-row'}`} aria-hidden="true">
      <span className="home-tile-picture"><CoverArtShape alone={lead} frame={lead ? frame : null} /></span>
      <div className="home-tile-head">
        <div className="home-tile-body">
          {context && <span className="home-tile-context"><SkeletonText width="4em" /></span>}
          <span className="home-tile-title"><SkeletonText width={['70%', '55%', '80%', '60%'][at % 4]} /></span>
          {Array.from({ length: lines }, (_, i) => <span key={i} className="home-tile-line"><SkeletonText width={['45%', '60%', '40%'][(at + i) % 3]} /></span>)}
        </div>
        {lead && <Skeleton height="44px" width="8em" radius="sm" />}
      </div>
    </div>
  );
}

export default HomeTile;
