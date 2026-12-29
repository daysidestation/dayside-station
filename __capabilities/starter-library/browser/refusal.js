/**
 * When an open installed item closes.
 *
 * An installed book page, score or picture is checked before it is shown and
 * again every few seconds while it is up. It closes only on a definite answer
 * against it: the station refuses it (403, 404) or serves something else than
 * what was opened. No answer (a deadline, no network, a restarting server) says
 * nothing about the item, so it stays up and is checked again.
 */
class ItemRefused extends Error {
  constructor(message) { super(message); this.name = 'ItemRefused'; }
}

export function refuseItem(message = 'Item unavailable') { throw new ItemRefused(message); }

export const isRefusal = error => error instanceof ItemRefused || error?.status === 403 || error?.status === 404;
