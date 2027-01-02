/**
 * The Door: nobody's balances show until a child is chosen. A finger at the
 * reader opens that child's bank (an identify lock: any recognized finger).
 * The faces from `config.people`, when listed, open a bank by tap; coins still
 * only move with a finger on the confirm sheet. The most-seen screen in the
 * bank: the household fingerprint glyph, breathing, red and shaking when the
 * reader does not know the finger. The drawing is not the scanner: a touch on
 * it is logged, so the count says whether the picture misleads.
 */
import { useEffect, useMemo, useState } from 'react';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import Skeleton, { SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';
import { Button } from '@/lib/ui/Button.jsx';
import getLogger from '@/lib/logging/Logger.js';
import { useBankIdentity } from '../identityContext.js';
import { marketApi } from '../../market/marketApi.js';
import { CurrencyIcon, Face } from '../components.jsx';
import { FingerPic } from '../pictures.jsx';

export default function Door({ people = [], nameOf, onOpen, onGrownUp = null }) {
  const logger = useMemo(() => getLogger().child({ component: 'economy-bank-door' }), []);
  const identity = useBankIdentity();

  const hasReader = !!identity?.registerIdentify;
  return (
    <div className="bank-door">
      <div className="bank-door__coins" aria-hidden="true">
        {['silver', 'gold', 'gems'].map((c) => <CurrencyIcon key={c} currency={c} size="5em" />)}
      </div>
      {hasReader ? <Reader identity={identity} onOpen={onOpen} logger={logger} /> : (
        <>
          <h1 className="bank-door__title">{people.length ? 'Tap your face to open your bank' : 'No accounts to show'}</h1>
          {people.length > 0 && <p className="bank-door__note">Coins move only with a finger on the garage scanner.</p>}
        </>
      )}
      {people.length > 0 && (
        <div className="bank-door__faces" aria-label="Or tap your face">
          {people.map((id) => (
            <Button key={id} variant="plain" className="bank-door__face" aria-label={`Open ${nameOf(id)}'s bank`}
              onClick={() => onOpen(id, 'tap')}>
              <Face id={id} name={nameOf(id)} size="lg" />
              <span>{nameOf(id)}</span>
            </Button>
          ))}
        </div>
      )}
      {hasReader && onGrownUp && (
        <Button variant="secondary" className="bank-door__grownup" onClick={() => { logger.info('bank.door.grown-up'); onGrownUp(); }}>Grown-up</Button>
      )}
    </div>
  );
}

// The identify intent tells the server to expect a finger. Only its setup
// waits for data. The time a child takes to touch the reader is their own.
function Reader({ identity, onOpen, logger }) {
  const { registerIdentify, clearUnlock, unlockState } = identity;
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState(null);
  const current = result?.attempt === attempt ? result : null;

  // The host may need a supervised unlock context after the intent opens.
  // A denial before readiness is a setup failure. Once scanning has begun
  // the same host state means an unknown finger and the lock stays armed.
  if (current?.outcome === 'registered' && unlockState !== 'preparing' && unlockState !== 'idle') {
    setResult({ ...current, outcome: unlockState === 'denied' ? 'failed' : 'loaded' });
  }
  const failed = current?.outcome === 'failed';
  const outcome = failed ? 'failed' : current?.outcome === 'loaded' ? 'loaded' : 'loading';

  useEffect(() => {
    if (outcome === 'loaded' && current.userId) onOpen(current.userId, 'finger');
  }, [outcome, current, onOpen]);

  useEffect(() => {
    if (failed) return;
    let live = true;
    let intent;
    let timer;
    const stop = () => {
      if (!live) return;
      live = false;
      clearTimeout(timer);
      if (intent) {
        clearUnlock?.();
        marketApi.cancelIntent(intent);
      }
    };
    const fail = () => {
      if (!live) return;
      stop();
      setResult({ attempt, outcome: 'failed' });
    };
    const arm = async () => {
      const response = await marketApi.openIntent({ owner: '*', action: 'identify', details: { device: 'bank-door' } });
      if (!response.ok || !response.value?.id) return fail();
      const { id, expiresAt } = response.value;
      if (!live) { marketApi.cancelIntent(id); return; }
      intent = id;
      const remaining = Date.parse(expiresAt) - Date.now();
      if (!Number.isFinite(remaining) || remaining <= 0) return fail();
      const ttl = Math.min(55000, Math.max(remaining / 2, remaining - 2000));
      timer = setTimeout(() => retry(n => n + 1), ttl);
      const scan = registerIdentify('bank-open');
      setResult({ attempt, outcome: 'registered' });
      // The host keeps listening on an unknown finger. A settled refusal
      // needs a new attempt, not an automatic loop against a denied reader.
      const verdict = await scan;
      if (!live) return;
      if (!verdict?.matched || !verdict.userId) return fail();
      setResult(previous => previous?.attempt === attempt ? { ...previous, userId: verdict.userId } : previous);
    };
    arm().catch(fail);
    return stop;
  }, [registerIdentify, clearUnlock, attempt, failed]);

  return (
    <DataSlot className="bank-door__reader" componentId="Door" regionId="reader" name="the scanner" outcome={outcome}
      placeholder={ReaderShape} onRetry={() => retry(n => n + 1)}>
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div className="bank-door__pad" onPointerDown={() => logger.info('bank.door.picture-touch')} aria-hidden="true">
        <FingerPic state={unlockState === 'denied' ? unlockState : null} />
      </div>
      <h1 className="bank-door__title">Your bank: put your finger on the scanner</h1>
      <p className="bank-door__note" role="status">
        {unlockState === 'denied' && 'That finger is not known. Try the finger you set up.'}
      </p>
    </DataSlot>
  );
}

function ReaderShape() {
  return (
    <div aria-hidden="true">
      <div className="bank-door__pad"><Skeleton height="8em" width="8em" circle /></div>
      <div className="bank-door__title"><SkeletonText center width="75%" /></div>
    </div>
  );
}
