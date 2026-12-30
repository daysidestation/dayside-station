/**
 * For long loops of synchronous work (parsing file after file): call the
 * returned function between items, and once `sliceMs` has been spent it lets
 * waiting requests run before the loop goes on. Cheap when nothing is due.
 */
export function takeTurns(sliceMs = 50) {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < sliceMs) return;
    await new Promise(resolve => { setImmediate(resolve); });
    since = performance.now();
  };
}
