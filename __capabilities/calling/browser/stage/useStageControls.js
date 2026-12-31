import { IconLayoutColumns, IconLayoutSidebarRight, IconPictureInPicture, IconRectangle, IconUsers } from '@tabler/icons-react';
import { useCallStage } from './CallStage.jsx';
import { readItem } from '../../portable/providers.mjs';

/** What an open item does to the called screen, in the words of its provider. */
export function sizeNames(provider) {
  const name = provider?.words?.name ?? 'Activity';
  return { away: 'Faces', beside: name + ' and faces', full: name + ' only' };
}
export const layoutNames = Object.freeze({ 'side-by-side': 'Side by side', focus: 'One large' });
export const layoutIcons = Object.freeze({ 'side-by-side': IconLayoutColumns, focus: IconPictureInPicture });
export const sizeIcons = Object.freeze({ away: IconUsers, beside: IconLayoutSidebarRight, full: IconRectangle });

/** Both ends show the station's copy of the choices, not what was pressed. An unavailable item can still be closed. */
export function useStageControls(providers) {
  const { stage, change, item, place, move } = useCallStage();
  const opening = stage.item?.opening;
  const provider = item && providers.get(item.provider);
  const open = picked => {
    const next = readItem(providers, { ...picked, opening: (providers.get(picked.provider)?.inCallOnly && picked.opening) || crypto.randomUUID() });
    return Boolean(next) && change({ do: 'open', item: next });
  };
  const show = choice => change({ do: 'show', ...choice });
  const handOver = () => change({ do: 'lead', opening, lead: stage.lead === 'caller' ? 'called' : 'caller' });
  const close = () => {
    if (item) provider?.onClose?.(item);
    return change({ do: 'close', opening });
  };
  return { item, place, provider, opening, lead: stage.lead, layout: stage.layout, size: opening ? stage.size : 'away', move, open, show, handOver, close };
}
