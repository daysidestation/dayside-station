/**
 * What is on the stage of one call. The station keeps this and is the referee: it takes a change only from the end
 * that may make it, gives it the next number, and answers with the whole of it. Pure, and it knows no provider.
 */
export const LAYOUTS = Object.freeze(['side-by-side', 'focus']);
/** `away`: only the faces, while the item stays open. */
export const SIZES = Object.freeze(['beside', 'full', 'away']);
export const WAYS = Object.freeze(['app', 'shell']);
export const ENDS = Object.freeze(['caller', 'called']);
export const PLACE_MAX = 8_000, ITEM_MAX = 16_000;
export const emptyStage = Object.freeze({ number: 0, item: null, place: null, lead: 'caller', size: 'beside', layout: 'side-by-side', way: 'app' });

const no = code => ({ ok: false, code });
const text = (value, longest) => typeof value === 'string' && value.length > 0 && value.length <= longest;
const fits = (value, most) => value !== null && typeof value === 'object' && JSON.stringify(value).length <= most;
const CHOICES = { layout: LAYOUTS, size: SIZES, way: WAYS };

/** @param {'caller'|'called'} from the end the credential belongs to, never what the message says */
export function changeStage(now, from, message) {
  const next = change => ({ ok: true, stage: { ...now, ...change, number: now.number + 1 } });
  switch (message?.do) {
    case 'open': {
      const { opening, provider, id, title, data = null } = message.item ?? {};
      if (from !== 'caller') return no('NOT_YOURS');
      if (!text(opening, 100) || !text(provider, 100) || !text(id, 300) || !text(title, 300) || (data !== null && !fits(data, ITEM_MAX))) return no('INVALID_ITEM');
      if (now.item?.opening === opening) return no('ALREADY_OPEN');
      return next({ item: { opening, provider, id, title, data }, place: null, lead: 'caller', size: now.size === 'away' ? 'beside' : now.size });
    }
    case 'close':
      if (from !== 'caller') return no('NOT_YOURS');
      if (!now.item || now.item.opening !== message.opening) return no('NOT_OPEN');
      return next({ item: null, place: null, lead: 'caller' });
    case 'lead':
      if (from !== 'caller') return no('NOT_YOURS');
      if (!now.item || now.item.opening !== message.opening) return no('NOT_OPEN');
      return ENDS.includes(message.lead) ? next({ lead: message.lead }) : no('INVALID_LEAD');
    case 'place':
      if (!now.item || now.item.opening !== message.opening) return no('NOT_OPEN');
      if (now.lead !== from) return no('NOT_LEADING');
      return fits(message.place, PLACE_MAX) ? next({ place: message.place }) : no('INVALID_PLACE');
    case 'show': {
      if (!ENDS.includes(from)) return no('NOT_YOURS');
      const change = Object.fromEntries(Object.keys(CHOICES).filter(key => key in message).map(key => [key, message[key]]));
      if (!Object.keys(change).length || Object.entries(change).some(([key, value]) => !CHOICES[key].includes(value))) return no('INVALID_CHOICE');
      return 'way' in change && from !== 'caller' ? no('NOT_YOURS') : next(change);
    }
    default: return no('UNKNOWN_CHANGE');
  }
}
/** Each end takes the newest it has seen. A copy that comes late, or twice, changes nothing. */
export const newerStage = (mine, theirs) => (theirs?.number > mine.number ? theirs : mine);
