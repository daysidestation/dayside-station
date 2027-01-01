import React from 'react';
import { FormDialog } from '@/lib/ui/FormDialog.jsx';
import { useOverlayFocusReturn } from '@/lib/ui/dismiss/useOverlayFocusReturn.js';
import { DispatchTargetPicker } from "../cast/DispatchTargetPicker.jsx";
import { ArtFrame } from '../shared/ArtFrame.jsx';
import { GameSend } from "../cast/GameSend.jsx";
import { isGame } from "../cast/gameTargets.js";
import { resultToQueueInput } from "../search/resultToQueueInput.js";
import { isContainerInput } from "../session/containerExpansion.js";
import { sendVerbOf, verbsOf, whereHeading } from "../shared/itemVerbs.js";
import { readingOf } from "../lib/reading.js";
import { mediaPlayContext, containerLaunch } from "../lib/mediaPlayContext.js";
import { compactCollection } from '@shared-contracts/media/item-action.mjs';

/** "Play Sonic the Hedgehog on…" — the one heading names the item. */
export function pickerHeading(verb, title) {
  const name = typeof title === 'string' ? title.trim() : '';
  return name ? `${verb} ${name} on…` : `${verb} on…`;
}

// Above the search dropdown (Mantine popover layer, 300): a picker opened from a search row must sit over
// the still-open results, not under them (FIND.1a/AC5).
const PICKER_Z_INDEX = 600;

export function ItemDestinationPicker({ action, onClose, returnFocusRef }) {
  const open = Boolean(action);
  useOverlayFocusReturn(open && Boolean(returnFocusRef), returnFocusRef);
  if (!open) return null;
  const modalProps = { opened: true, onClose, returnFocus: !returnFocusRef, zIndex: PICKER_Z_INDEX };
  const item = resultToQueueInput(action.item);
  if (isGame(action.item)) {
    const heading = (
      <span className="cast-game-heading">
        <ArtFrame alone item={action.item} menu={false} />
        <span>{`${verbsOf(action.item).to} ${item.title || 'this game'}`}</span>
      </span>
    );
    return <FormDialog {...modalProps} title={heading}>
      <GameSend item={action.item} onComplete={onClose} />
    </FormDialog>;
  }
  if (readingOf(action.item)) {
    return <FormDialog {...modalProps} title={pickerHeading(sendVerbOf(action.item), item.title)}>
      <DispatchTargetPicker source={{ show: { contentId: item.contentId }, title: item.title, item: { contentId: item.contentId, title: item.title, mediaType: 'document' } }}
        verb={sendVerbOf(action.item)} why={action.why} onComplete={onClose} />
    </FormDialog>;
  }
  if (action.kind === 'showBrieflyOn') {
    // Show briefly (RQ-PLAY-11): over the screen's programme, which then returns.
    return <FormDialog {...modalProps} title={pickerHeading('Show briefly', item.title)}>
      <DispatchTargetPicker source={{ play: item.contentId, title: item.title, brief: true }} verb="Show briefly" why={action.why} onComplete={onClose} />
    </FormDialog>;
  }
  const adding = action.kind === 'addOn';
  // Sent to a screen, whose Player reports how it started (media tech doc,
  // "The item channel"). `action.entry` / `action.launchedFrom`: where the tap was.
  const container = isContainerInput(item);
  const playContext = mediaPlayContext({
    remote: true,
    entry: action.entry,
    launchedFrom: container ? containerLaunch(item.contentId, action.item) : action.launchedFrom,
  });
  // `action.items`: several leaf items played as one queue (History's ▶).
  const start = Number.isFinite(action.startAt) ? { seconds: action.startAt, resume: false } : {};
  const collectionItems = !adding && Array.isArray(action.items) && action.items.length > 1
    ? action.items.map((entry, index) => ({ ...resultToQueueInput(entry), ...(index === 0 ? start : {}), playContext: mediaPlayContext({ remote: true, entry: action.entry, launchedFrom: action.launchedFrom }) }))
    : null;
  const source = {
    [adding ? 'queue' : 'play']: item.contentId, title: item.title,
    // Several items ride a GET query to a screen: compacted (id and title, one shared context).
    itemAction: compactCollection({
      kind: adding ? 'add' : 'playNow', item: { ...item, playContext, ...start }, clearRest: !adding && (container || !!collectionItems),
      ...(collectionItems ? { collectionItems } : {}),
    }),
  };
  return <FormDialog {...modalProps} title={adding ? pickerHeading('Add', item.title) : `${whereHeading(action.item, item.title)}…`}>
    <DispatchTargetPicker source={source} verb={adding ? 'Add' : sendVerbOf(action.item)} why={action.why} onComplete={onClose} />
  </FormDialog>;
}
