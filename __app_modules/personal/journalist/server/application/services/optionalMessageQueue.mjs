// Queue bookkeeping can fail independently of a journal prompt or an answer.
// Keep the repository strict. Do not swallow unrelated application failures.
export async function tryQueueOperation(logger, operation, run) {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if (error?.code !== 'QUEUE_READ_FAILED' && error?.code !== 'QUEUE_WRITE_FAILED') throw error;
    logger.warn?.('journalist.queue.unavailable', { operation, code: error.code });
    return { ok: false };
  }
}
