/** Start the receiver only after HTTP is listening, and release it on shutdown. */
export async function startAmbienceReceiver({server, signals = process, createReceiver, logger = console}) {
  let receiver = null;
  let stopPromise = null;
  const stop = () => {
    if (!stopPromise) {
      server?.off?.('listening', onListening);
      server?.off?.('error', onError);
      server?.off?.('close', onClose);
      signals?.off?.('SIGTERM', onSignal);
      stopPromise = receiver ? Promise.resolve().then(() => receiver.stop()) : Promise.resolve();
    }
    return stopPromise;
  };
  const cleanup = () => { void stop().catch(error => logger.warn?.('ambience.receiver.stop_failed', {error:error.message})); };
  const onClose = () => cleanup();
  const onSignal = () => cleanup();
  const onError = error => {
    cleanup();
    // Preserve Node's usual fatal handling when no other listener handles it.
    if (!server?.listenerCount?.('error')) throw error;
  };
  const onListening = () => {
    if (stopPromise || receiver) return;
    server?.off?.('error', onError);
    try { receiver = createReceiver(); receiver.start(); }
    catch (error) {
      logger.warn?.('ambience.receiver.start_failed', {error:error.message});
      cleanup();
    }
  };
  server?.once?.('close', onClose);
  signals?.once?.('SIGTERM', onSignal);
  if (server?.listening) onListening();
  else { server?.once?.('error', onError); server?.once?.('listening', onListening); }
  return { stop, stopped: () => stopPromise ?? Promise.resolve() };
}
