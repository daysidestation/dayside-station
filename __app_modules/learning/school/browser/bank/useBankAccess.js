import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AccessSessionContext, scopedSessionKey } from '@/modules/Auth/useAccessSession.js';
import { useOpenHousehold } from '@/modules/Auth/useOpenHousehold.js';
import { isPublicDisplay } from '@/modules/Station/isPublicDisplay.js';
import { personalRewards } from '../rewards/RewardsChest.jsx';
import { useRewards } from '../../../../../frontend/src/lib/economy/RewardCollection.jsx';

export function useBankScope() {
  // A roster claim is navigation only. The bank also needs the account's
  // current self projection. A new session invalidates even same-child work.
  const session = useContext(AccessSessionContext);
  // Access mode off or warn: the household uses the bank as it is, under the bank's own checks.
  const open = useOpenHousehold();
  const household = open && JSON.stringify(['household', open.owner]);
  const bankKey = household ?? (session?.state === 'signed-in' && session.householdId && session.accountId
    && session.personId && session.sessionId && !isPublicDisplay()
    ? JSON.stringify([scopedSessionKey(session), session.policyRevision]) : null);
  const bankScope = useMemo(() => bankKey && { key: bankKey }, [bankKey]);
  const currentBankScope = useRef(bankScope);
  currentBankScope.current = bankScope;
  const [pendingBank, setPendingBank] = useState(null);
  return { session, bankScope, currentBankScope, pendingBank, setPendingBank };
}

export function useBankAccess({
  pendingBank, setPendingBank, bankScope, bankLaunch, directBank, directLearnerId,
  identityScope, setBankLaunch, openSection,
}) {
  const bankSubject = pendingBank?.learnerId ?? bankLaunch?.learnerId ?? (directBank ? directLearnerId : null);
  const { view: bankView, loading: checkingBank, error: bankError } = useRewards(personalRewards(bankScope ? bankSubject : null));
  const identified = Boolean(bankScope && bankSubject && !bankError && bankView?.learnerId === bankSubject
    && bankView.actions?.includes('earnings.history'));

  useEffect(() => {
    if (!pendingBank) return;
    const { mountRequest, learnerId, tab, scope } = pendingBank;
    if (scope === bankScope && checkingBank && mountRequest.isCurrent()) return;
    setPendingBank(null);
    if (!mountRequest.isCurrent() || scope !== bankScope || !identified || identityScope.current.learnerId !== learnerId) {
      mountRequest.refuse();
      return;
    }
    setBankLaunch({ mountRequestId: mountRequest.id, learnerId, tab, scope });
    openSection('bank', mountRequest);
  }, [pendingBank, bankScope, checkingBank, identified, openSection, setBankLaunch, identityScope, setPendingBank]);
  return { bankSubject, checkingBank, identified };
}
