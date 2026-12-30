/**
 * A title in a queue that is opened when its turn comes.
 *
 * A saved query may hold titles to look at, such as a series. In a queue it is `unopened: true`: an entry without a
 * media address, for which `/play` finds the one part that is next.
 */

/** The fields that say so, of an entry or an item, for a copy that names its fields one by one. */
export function titleFields(item) {
  return {
    ...(item?.unopened === true ? { unopened: true } : {}),
  };
}
