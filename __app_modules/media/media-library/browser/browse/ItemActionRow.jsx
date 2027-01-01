import { ChapterList, useChapters } from '../../../../../__capabilities/playback/browser/chapters.mjs';
// One item's row of play controls: the info view's row 1, shared with the
// Browse header so a container page and an info page offer the same controls
// with the same labels. Since 2026-12-01 (owner: "play(dst) UX consolidated")
// it is ONE Play control and More ⋯: the Play control is a split button whose
// main part plays where it says ("Play on Office Screen", "Play here",
// "Resume on … · 42:10") and whose ▾ opens the destination list
// (search/DestinationList.jsx) for this one play; the header's destination
// stays. "Play here" and "Play on…" are rows of that list, not buttons.
import { reportingNote } from '../fleet/reportingLabel.js';
import { FleetContext } from '../fleet/FleetProvider.jsx';
import React, { useContext, useEffect, useRef, useState } from 'react';
import { Text, Button, Group, Loader, Menu, Switch } from '@mantine/core';
import { IconChevronDown, IconPlayerPlayFilled, IconRowInsertTop, IconCast, IconRotate, IconDots } from '@tabler/icons-react';
import { ActionMenu } from '@/lib/ui/ActionMenu.jsx';
import { askKind, useContentDispatch } from "../search/useContentDispatch.js";
import { ItemDestinationPicker } from "../actions/ItemDestinationPicker.jsx";
import { useItemVerbs } from "../household/useItemVerbs.jsx";
import { entryIcon } from "../household/entryIcon.js";
import { useOpenWindow } from '../cast/useOpenWindow.js';
import { usePutOnDisplay } from './PutOnDisplay.jsx';
import { useFavourites } from "../household/useHousehold.js";
import { itemLabels, verbsOf, whereHeading } from "../shared/itemVerbs.js";
import { itemMenuEntries, menuItemKind, MENU_LABELS, resumeLabel } from "../actions/itemMenuTable.js";
import { earlierPlace, resumePlan, spotLine } from "../household/householdModel.js";
import { formatTime } from "../shell/formatTime.js";
import { useCollectionContinue } from "../household/collectionContinue.js";
import { usePlaybackQuality } from "../quality/PlaybackQualityProvider.jsx";
import { supportsQualityOverrides } from "../quality/PlaybackQualityButtons.jsx";
import { useStartingOn } from "../cast/useStartingOn.js";
import { usePressHoldOffer } from "../../../../../frontend/src/lib/ui/usePressHoldOffer.js";
import mediaLog from "../logging/mediaLog.js";
import { usePlayDestination } from "../habits/usePlayDestination.js";
import { destinationLabels } from "../habits/playDestination.js";
import { usePlayingOn } from "../fleet/usePlayingOn.js";
import { usePhoneKeeps } from "../cast/usePhoneKeeps.jsx";
import { GameActionRow } from "./GameActionRow.jsx";
import { holdsGames, isGame } from "../cast/gameTargets.js";
import { ReadActionRow } from "./ReadActionRow.jsx";
import { readingOf } from "../lib/reading.js";
import { containerLaunch } from "../lib/mediaPlayContext.js";
import { DestinationMenu, currentRowId } from "../search/DestinationList.jsx";
import { useContainerShuffle } from "./containerShuffle.js";
import { offersShuffle } from "../../../../../__capabilities/content-catalog/browser/kind-labels.mjs";

// More ⋯ entries keep the test ids their buttons had before the owner's
// 2026-11-26 ruling moved them here.
const MORE_TEST_ID = {
  fromStart: 'detail-from-start', fromEarlier: 'detail-from-earlier', shuffle: 'detail-shuffle', playNext: 'detail-play-next', playFirst: 'detail-up-next', add: 'detail-add',
  addOn: 'detail-add-on', openWindow: 'detail-open-window', showBrieflyOn: 'detail-show-briefly', quality: 'detail-quality',
  favourite: 'detail-favourite', unfavourite: 'detail-favourite', putOnDisplay: 'detail-put-on-display', watched: 'detail-watched', unwatched: 'detail-unwatched',
};

// "720p" / "Custom" beside Quality… when this item has an override.
function qualitySummary(quality, item) {
  if (!quality || !supportsQualityOverrides(item)) return null;
  const overrides = quality.getOverrides(item.contentId ?? item.id);
  if (overrides.maxResolution) return `${overrides.maxResolution}p`;
  return Object.keys(overrides).length ? 'Custom' : null;
}

// The info view's More ⋯: every verb that is not row 1, grouped by the table's
// dividers. Esc closes it and leaves focus on More (ActionMenu), never the page.
function DetailMoreMenu({ contentId, entries, qualitySummary: summary, playNextHold, onPick, testIds }) {
  const menuIds = testIds.menu;
  const pick = (kind) => () => {
    mediaLog.detailMorePicked({ contentId, verb: kind });
    onPick(kind);
  };
  return (
    <ActionMenu
      withinPortal
      position="bottom-end"
      shadow="sm"
      onOpen={() => mediaLog.detailMoreOpened({ contentId, entries: entries.filter((e) => !e.divider).length })}
      dropdownProps={{ 'data-testid': testIds.moreMenu }}
      trigger={(
        <Button variant="subtle" color="gray" className="detail-more" data-testid={testIds.more} rightSection={<IconDots size={16} />}>
          {MENU_LABELS.more}
        </Button>
      )}
    >
      {entries.map((entry, index) => {
        if (entry.divider) return <Menu.Divider key={`divider-${index}`} />;
        const Icon = entryIcon(entry.kind);
        const leftSection = Icon ? <Icon size={16} /> : null;
        if (entry.kind === 'playNext') {
          return (
            <React.Fragment key="playNext">
              <Menu.Item data-testid={menuIds.playNext} leftSection={leftSection}
                closeMenuOnClick={!playNextHold.offered} {...playNextHold.bind}
                onClick={playNextHold.guardClick(pick('playNext'))}>
                {entry.label}
              </Menu.Item>
              {playNextHold.offered && (
                <Menu.Item data-testid="detail-play-next-front" leftSection={<IconRowInsertTop size={16} />}
                  onClick={() => { playNextHold.dismiss(); pick('playNextFront')(); }}>
                  {MENU_LABELS.playNextFront}
                </Menu.Item>
              )}
            </React.Fragment>
          );
        }
        return (
          <Menu.Item key={entry.kind}
            data-testid={menuIds[entry.kind] ?? (/^keepOn:/.test(entry.kind) ? 'detail-keep-on' : /^unkeepOn:/.test(entry.kind) ? 'detail-unkeep-on' : /^cancelKeepOn:/.test(entry.kind) ? 'detail-cancel-keep' : undefined)}
            leftSection={leftSection}
            rightSection={entry.kind === 'quality' && summary ? <Text size="xs" c="dimmed">{summary}</Text> : null}
            onClick={pick(entry.kind)}>
            {entry.label}
          </Menu.Item>
        );
      })}
    </ActionMenu>
  );
}


const DEFAULT_TEST_IDS = Object.freeze({
  row: 'detail-row-one', play: 'detail-play-now', choose: 'detail-play-choose', shuffleSwitch: 'detail-shuffle-switch',
  more: 'detail-more', moreMenu: 'detail-more-menu', menu: MORE_TEST_ID,
});

/** Row 1 of an item: its Play control and More, or for something to read its Read buttons (ReadActionRow). */
export function ItemActionRow(props) {
  if (isGame(props.item)) return <GameActionRow {...props} />;
  // A console holds games and opens as their list, as a series of magazines does.
  return readingOf(props.item) || holdsGames(props.item) ? <ReadActionRow {...props} /> : <PlayActionRow {...props} />;
}

/** "Resume here · 26:00": on a phone the time is only read out, since what is left stands above. */
function TimedLabel({ words, time }) {
  return (
    <span className="detail-play-timed">
      <span className="detail-play-words">{words}</span>
      <span className="detail-play-time"><span className="detail-play-dot"> · </span>{time}</span>
    </span>
  );
}

/**
 * Row 1 of the info view, shared with the Browse header: the filled Play
 * control ("▶ Play on <dest>", Start over on <screen> when the item is
 * already there) with its ▾ destination list, and More ⋯ from the one menu
 * table.
 *
 * `testIds` renames the controls for another page (Browse keeps its
 * `browse-dispatch-*` ids); `stopPreview` runs before any verb that sends the
 * item anywhere; `entry`/`pendingResume` are the household entry for a leaf.
 * `infoPending`: `item` is the tapped row and the page's own info is on its way.
 * `children` sit between the row and the item's chapters (the info view's summary).
 */
function PlayActionRow({
  item, contentId, collection = false, entry = null, pendingResume = false,
  playRef = null, stopPreview = () => {}, testIds = DEFAULT_TEST_IDS, surface = 'detail', infoPending = false,
  children = null,
}) {
  const chapters = useChapters(collection ? null : { ...item, contentId });
  const [oneShot, setOneShot] = useState(null);
  const [chooseOpen, setChooseOpen] = useState(false);
  const chooseRef = useRef(null);
  const { dispatchLeafVerb, playContainerAsQueue, addContainerToQueue } = useContentDispatch();
  // A collection plays as a whole, replacing the queue (Browse's ▶ before
  // 2026-11-27 did the same); a leaf plays through the household verbs.
  // Where the tap was, for the play's context (media tech doc, "The item channel").
  const from = { entry: { point: surface === 'browse' ? 'browse' : 'details' } };
  const playWhole = (shuffle = false) => {
    if (!playContainerAsQueue) return dispatchLeafVerb(shuffle ? 'shuffle' : 'playNow', contentId, item, from);
    return shuffle ? playContainerAsQueue(contentId, item, { ...from, shuffle: true }) : playContainerAsQueue(contentId, item, from);
  };
  const { run, overlays, nameFor } = useItemVerbs();
  const putOnDisplay = usePutOnDisplay();
  const { offered: windows } = useOpenWindow();
  const phoneKeeps = usePhoneKeeps();
  const { destinationFor } = usePlayDestination();
  const favourites = useFavourites();
  const quality = usePlaybackQuality();
  const { isStarting } = useStartingOn();
  // A press before the saved place is read is taken at once and shown as starting. It starts when the
  // place comes (or is overdue, useHouseholdEntry), or when the page is left; without one the playback resolver decides.
  const [pressed, setPressed] = useState(null);
  const starting = isStarting(contentId) || pressed !== null;
  const { playingOnFor, startOver: startOverOn } = usePlayingOn();
  const on = playingOnFor(contentId);
  const playNextHold = usePressHoldOffer({ onOffered: () => mediaLog.playNextHoldOffered({ surface }) });
  const ids = { ...DEFAULT_TEST_IDS, ...testIds, menu: { ...MORE_TEST_ID, ...(testIds.menu ?? {}) } };
  const fleet = useContext(FleetContext);
  const where = destinationFor(item);
  const elsewhere = where.targetIds.length > 0;
  const whereName = elsewhere ? itemLabels(item, where).short : null;
  const keep = phoneKeeps.forItem(item);
  const favourite = favourites.has(contentId);
  const startPressed = useRef(null);
  startPressed.current = pressed && ((saved) => {
    const { of, targetIds } = pressed;
    return run('playNow', of, { entry: saved, entryPoint: from.entry, ...(targetIds ? { targetIds } : {}) });
  });
  const placeRead = pressed !== null && (!pendingResume || pressed.contentId !== contentId);
  useEffect(() => {
    if (!placeRead) return;
    const start = startPressed.current;
    startPressed.current = null;
    setPressed(null);
    start?.(pressed.contentId === contentId ? entry : null);
  }, [placeRead, pressed, contentId, entry]);
  useEffect(() => () => { startPressed.current?.(null); }, []);
  const playItem = (targetIds = null) => {
    if (pendingResume) { setPressed({ of: item, contentId, targetIds }); return null; }
    return run('playNow', item, { entry, entryPoint: from.entry, ...(targetIds ? { targetIds } : {}) });
  };
  // PLAY names the resume point (owner-approved 2026-11-27): a leaf with a
  // saved spot reads "Resume on X · 42:10"; a show under way reads
  // "Continue S3E7 on X". From the start moves to More.
  const { continueFor } = useCollectionContinue();
  const cont = collection && !on ? continueFor(item) : null;
  const plan = !collection && !on ? resumePlan(entry, item) : { kind: 'start' };
  const earlier = !collection && !on ? earlierPlace(entry) : null;
  const resumeAt = plan.kind === 'continue' ? plan.spot.playhead : null;
  const resumable = !!cont || plan.kind !== 'start';
  const { sentence } = itemLabels(item, where);
  const resumeWords = itemLabels(item, where, { resume: true }).sentence;
  // A container page's Shuffle switch (remembered per container): when on,
  // the Play control's main part and its ▾ both play shuffled.
  const [shuffleOn, setShuffleOn] = useContainerShuffle(collection ? contentId : null);
  // A work that plays in its own order offers none, whatever was remembered for it.
  const shuffles = collection && offersShuffle(item);
  // Only the page's info says that it does: until then a remembered switch waits.
  const switchedOn = shuffleOn && !infoPending;
  const shuffled = shuffles && switchedOn && !on;
  const resume = resumable && !cont ? resumeLabel(resumeWords, resumeAt) : null;
  const plainLabel = cont ? `${cont.label}${elsewhere ? ` on ${whereName}` : where.source === 'ask' ? ' on…' : ' here'}`
    : resume ? resume.words : sentence;
  const shuffleLabel = shuffles ? destinationLabels(where, { verb: 'Shuffle' }).sentence : null;
  const playLabel = on ? `Start over on ${on.name}` : shuffled ? shuffleLabel : plainLabel;
  // Its device's answer comes after the button is drawn: the words stay as they were and the note is a small line in the
  // height the button has, so nothing under it moves.
  const note = on ? null : reportingNote(fleet, where.targetIds);
  // The saved time stands beside the words; a phone only reads it out.
  const playTime = on || shuffled ? null : resume?.time ?? null;
  // The Shuffle switch flips the label; the other one is laid in the same
  // cell, unseen, so the control keeps the wider width and nothing beside it
  // moves (owner, 2026-12-01).
  // The place, read after the row is drawn, turns Play into Resume with its time: the same
  // cell holds that width from the start, and keeps it whichever way the answer goes.
  const [waitedFor, setWaitedFor] = useState(null);
  if (!collection && pendingResume && waitedFor !== contentId) setWaitedFor(contentId);
  const longest = !collection && !on && waitedFor === contentId ? resumeLabel(resumeWords, Number(item?.duration) || 3600) : null;
  const spareLabel = longest ? <TimedLabel words={longest.words} time={longest.time} />
    : collection && !on ? (shuffled ? plainLabel : shuffleLabel) : null;
  // Play the next part; `targetIds` when one was picked from the list.
  const playContinue = (targetIds = null) => {
    const episode = { id: cont.contentId, title: cont.title, type: 'episode', itemType: 'leaf' };
    mediaLog.collectionContinued({ collectionId: contentId, contentId: cont.contentId, label: cont.label });
    // The next episode is started from inside its show's page.
    const inside = { ...from, launchedFrom: containerLaunch(contentId, item), ...(targetIds ? { targetIds } : {}) };
    if (dispatchLeafVerb('playNow', cont.contentId, episode, inside) === 'ask') setOneShot({ kind: 'playOn', item: episode, ...inside });
  };
  // ▶ asks where (nothing chosen, a film): the main part opens the list too.
  const asks = !on && where.source === 'ask';
  // One play on the screens picked from the ▾ list ([] = here).
  const playOn = (targetIds) => {
    stopPreview();
    if (shuffled) {
      if (playContainerAsQueue) playContainerAsQueue(contentId, item, { ...from, targetIds, shuffle: true });
      else dispatchLeafVerb('shuffle', contentId, item, { ...from, targetIds });
      return;
    }
    if (cont) { playContinue(targetIds); return; }
    if (collection) { playContainerAsQueue(contentId, item, { ...from, targetIds }); return; }
    playItem(targetIds);
  };
  const title = item?.title ? String(item.title) : null;
  return (
    <>
      <Group className="detail-actions detail-row-one" gap="sm" data-testid={ids.row}>
        <Button.Group className="detail-play-split">
          <Button
            data-testid={ids.play}
            className="detail-play-primary"
            // The note is its own line, drawn without a separator: it is read out after the words.
            aria-label={note ? `${playLabel}${playTime ? ` · ${playTime}` : ''} · ${note}` : undefined}
            ref={playRef}
            onKeyDown={(e) => { if (e.key === 'Enter' && e.repeat) e.preventDefault(); }}
            leftSection={starting ? <Loader size={18} /> : on ? <IconRotate size={18} /> : elsewhere ? <IconCast size={18} /> : <IconPlayerPlayFilled size={18} />}
            disabled={starting}
            data-busy={starting || undefined}
            onClick={() => {
              stopPreview();
              if (asks) { setChooseOpen(true); return; }
              if (on) { startOverOn(on, contentId); return; }
              if (shuffled) { if (playWhole(true) === 'ask') setChooseOpen(true); return; }
              if (cont) { playContinue(); return; }
              const route = collection ? playWhole() : playItem();
              if (route === 'ask') setChooseOpen(true);
            }}
          >
            <span className="detail-play-label">
              {playTime ? (
                <TimedLabel words={playLabel} time={playTime} />
              ) : <span className="detail-play-words">{playLabel}</span>}
              {note && <span className="detail-play-note" data-testid={`${ids.play}-note`}>{note}</span>}
              {spareLabel && spareLabel !== playLabel && (
                <span className="detail-play-label-spare" aria-hidden="true" data-testid={`${ids.play}-spare`}>{spareLabel}</span>
              )}
            </span>
          </Button>
          <DestinationMenu
            opened={chooseOpen}
            onOpenChange={setChooseOpen}
            returnFocusRef={chooseRef}
            item={item}
            checkedId={on ? null : currentRowId(where)}
            onPick={(targetIds) => playOn(targetIds)}
            onChooseSeveral={() => { stopPreview(); setOneShot({ kind: 'playOn', item, ...from }); }}
            heading={whereHeading(item, title)}
            via="play-control"
            testId={`${ids.choose}-list`}
            target={(
              <Button
                ref={chooseRef}
                data-testid={ids.choose}
                className="detail-play-primary detail-play-choose"
                aria-label={title ? `Choose where to play ${title}` : 'Choose where to play'}
                title="Choose where to play"
                aria-haspopup="menu"
                aria-expanded={chooseOpen}
                px={10}
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowDown' || chooseOpen) return;
                  e.preventDefault();
                  setChooseOpen(true);
                }}
              >
                <IconChevronDown size={18} aria-hidden />
              </Button>
            )}
          />
        </Button.Group>
        {shuffles && (
          <Switch
            className="detail-shuffle-switch"
            data-testid={ids.shuffleSwitch}
            label="Shuffle"
            size="md"
            checked={switchedOn}
            disabled={infoPending}
            onChange={(event) => setShuffleOn(event.currentTarget.checked)}
          />
        )}
        <DetailMoreMenu
          contentId={contentId}
          testIds={ids}
          entries={itemMenuEntries({
            surface: 'detail',
            kind: menuItemKind({ collection }),
            shuffle: shuffles,
            verbs: verbsOf(item),
            where: { elsewhere, short: whereName },
            favourite,
            quality: !!quality && supportsQualityOverrides(item),
            keep: keep.entries,
            resumable,
            earlier: earlier && spotLine(earlier, nameFor, formatTime),
            displayable: putOnDisplay.offers(item),
            windows,
          })}
          qualitySummary={qualitySummary(quality, item)}
          playNextHold={playNextHold}
          onPick={(kind) => {
            if (kind === 'quality') { quality.openForItem(item); return; }
            if (phoneKeeps.run(kind, item)) return;
            if (kind === 'favourite' || kind === 'unfavourite' || kind === 'watched' || kind === 'unwatched' || kind === 'putOnDisplay') { run(kind, item); return; }
            stopPreview();
            if (kind === 'openWindow') { run(kind, { ...item, id: contentId }); return; }
            if (kind === 'addOn' || kind === 'showBrieflyOn') { setOneShot({ kind, item, ...from }); return; }
            if (kind === 'fromEarlier') {
              mediaLog.spotChosen({ contentId, startAt: earlier.playhead, deviceId: earlier.deviceId });
              const there = { ...from, startAt: earlier.playhead };
              if (dispatchLeafVerb('playNow', contentId, item, there) === 'ask') setOneShot({ kind: 'playOn', item, ...there });
              return;
            }
            if (kind === 'fromStart') {
              mediaLog.playFromStart({ contentId, surface });
              const route = collection ? playWhole() : dispatchLeafVerb('playNow', contentId, item, { ...from, startAt: 0 });
              if (route === 'ask') setOneShot({ kind: 'playOn', item, ...from, ...(collection ? {} : { startAt: 0 }) });
              return;
            }
            if (kind === 'playNextFront') { mediaLog.playNextFrontChosen({ surface }); if (dispatchLeafVerb('playFirst', contentId, item, from) === 'ask') setOneShot({ kind: 'addOn', item, ...from }); return; }
            if (collection && kind === 'shuffle') { if (playWhole(true) === 'ask') setOneShot({ kind: 'playOn', item, ...from }); return; }
            if (collection && kind === 'add' && addContainerToQueue) { if (addContainerToQueue(contentId, item, from) === 'ask') setOneShot({ kind: 'addOn', item, ...from }); return; }
            if (dispatchLeafVerb(kind, contentId, item, from) === 'ask') setOneShot({ kind: askKind(kind), item, ...from });
          }}
        />
      </Group>
      {children}
      {chapters.length > 0 && <ChapterList chapters={chapters} seconds={entry?.playhead} seek={startAt => {
        stopPreview();
        const route = dispatchLeafVerb('playNow', contentId, item, { ...from, startAt });
        if (route === 'ask') setOneShot({ kind: 'playOn', item, ...from, startAt });
      }} />}
      <ItemDestinationPicker action={oneShot} onClose={() => setOneShot(null)} />
      {overlays}
    </>
  );
}

export default ItemActionRow;
