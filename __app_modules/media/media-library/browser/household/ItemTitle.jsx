import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { readableTitle } from './householdModel.js';

/** What a player holds, by name. One queued by its id alone is drawn as loading while its name is read (attachNames). */
export const ItemTitle = ({ item }) => (item?.naming ? <SkeletonText width="9em" /> : readableTitle(item));

/** The same for a label or a tooltip: null while the name is read. */
export const titleSaid = (item) => (item && !item.naming ? readableTitle(item) : null);
