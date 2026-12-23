import { listenOnLoopback, loopbacks } from '#system/http/loopbackListener.mjs';
import { createOperatorRouter } from '#api/v1/routers/operator.mjs';
import { NodeLocalOperatorKey } from '#adapters/auth/NodeLocalOperatorKey.mjs';

export function configureLocalOperator({ env, syncedRoots, uid, logger }) {
  if (env.DAYSIDE_LOCAL_OPERATOR_ENABLED !== '1') return null;
  const invalid = () => new Error('The local operator needs an explicit numeric loopback origin and port');
  let origin;
  try { origin = new URL(env.DAYSIDE_OPERATOR_URL); }
  catch { throw invalid(); }
  const host = origin.hostname === '[::1]' ? '::1' : origin.hostname;
  const port = Number(origin.port);
  if (origin.protocol !== 'http:' || !loopbacks.has(host) || !port || origin.origin !== env.DAYSIDE_OPERATOR_URL) throw invalid();
  const credentials = new NodeLocalOperatorKey({ keyFile: env.DAYSIDE_OPERATOR_KEY_FILE, syncedRoots, uid });
  return {
    enrollment: { verifyOperator: credentials.verify, rotateOperator: credentials.rotate,
      verifyRecovery: proof => {
        if (!env.DAYSIDE_RECOVERY_KEY_FILE) return null;
        const recovery = new NodeLocalOperatorKey({ keyFile: env.DAYSIDE_RECOVERY_KEY_FILE, syncedRoots, uid });
        const key = recovery.verify(proof);
        return key && { recovery, key };
      },
      consumeRecovery: ({ recovery, key }) => recovery.rotate(key),
      notifyRecovery: event => logger.warn('access.operator.emergency_recovery', event),
    },
    listen: (authority, allowOperation) => listenForLocalOperator({ authority, allowOperation, host, port, logger }),
  };
}

export async function listenForLocalOperator({ authority, allowOperation, host, port, logger }) {
  if (!authority || !loopbacks.has(host) || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('Invalid local operator listener configuration');
  }
  return listenOnLoopback({ host, port,
    router: createOperatorRouter({ authority, allowOperation, extractProof: req => req.get('X-Dayside-Operator-Key') }),
    onRequestError: () => logger?.error?.('access.operator.request_failed'),
    onListenerError: () => logger?.error?.('access.operator.listener_failed') });
}
