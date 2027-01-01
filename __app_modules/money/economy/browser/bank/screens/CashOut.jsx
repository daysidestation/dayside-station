/**
 * Get dollars (cash out): turn earned coins into a printed certificate a
 * parent pays in real money. Controls on the left; on the right the trade
 * drawn: the stack of coins going and the bill they become. The quote says how
 * many dollars and how many coins can go (only earned coins cash out).
 * Certificates not yet paid are listed.
 */
import { useCallback, useEffect, useState } from 'react';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import Skeleton, { SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';
import { useLoadingRegion } from '#frontend/lib/ui/useLoadingRegion.js';
import { useBankRead, denied } from '../useBankRead.js';
import { Button } from '@/lib/ui/Button.jsx';
import { marketApi } from '../../market/marketApi.js';
import { Amount, Empty, ScreenHead, Stepper } from '../components.jsx';
import { BillPic, StackPic } from '../pictures.jsx';
import { IconArrowRight } from '@tabler/icons-react';
import { amountText, coinWord, currencyName, dayText, usdText, wholeCoins } from '../bankFormat.js';

export default function CashOut(props) {
  return <CashOutQuote key={props.person} {...props} />;
}

function CashOutQuote({ bank, person, confirm, confirming, onBack }) {
  const [want, setCoins] = useState(1);
  const [limits, setLimits] = useState(null);
  const read = useCallback(async () => {
    // One selection can take two reads if the minimum or balance changed.
    // Do not loop if prices change again during that correction.
    let amount = want;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const result = await marketApi.cashOutQuote(person, amount);
      if (!result.ok) return result;
      const q = result.value;
      if (q?.coins !== amount || !Number.isFinite(q.eligible) || !Number.isFinite(q.usd)
        || !Number.isFinite(q.usdPerCoin) || !q.currency || !(Date.parse(q.expiresAt) > Date.now())
        || (q.minCoins != null && !Number.isFinite(q.minCoins))) return { ok: false };
      const min = Math.max(1, q.minCoins ?? 1);
      const max = wholeCoins(q.eligible);
      if (max < min || (amount >= min && amount <= max)) return result;
      amount = Math.max(min, Math.min(amount, max));
    }
    return { ok: false };
  }, [person, want]);
  const active = !confirming || !!limits;
  const { data: quote, error, loading, reload, outcome } = useBankRead(active ? read : null, want === 1 ? 0 : 300);

  // Leave the stepper usable while replacing the price, unless access was lost.
  if (quote && limits !== quote) setLimits(quote);
  if (denied(error) && limits) setLimits(null);
  const minCoins = Math.max(1, limits?.minCoins ?? 1);
  const max = wholeCoins(limits?.eligible ?? 0);
  const coins = quote?.coins ?? want;
  const [wasConfirming, setConfirming] = useState(confirming);
  if (wasConfirming !== confirming) {
    setConfirming(confirming);
    if (!confirming && limits) reload();
  }
  const empty = !!limits && max < minCoins;
  const state = empty || !active ? 'empty' : outcome;
  const timing = useLoadingRegion('CashOut', 'quote', state, 'api', false, want);
  const cur = limits?.currency || 'gold';
  const expires = Date.parse(quote?.expiresAt);
  const available = !!quote && !empty && !loading && !error && !confirming;
  useEffect(() => {
    if (!available) return;
    let timer;
    const check = () => {
      const remaining = expires - Date.now();
      if (remaining <= 0) reload();
      else timer = setTimeout(check, Math.min(remaining, 2147483647));
    };
    check();
    return () => clearTimeout(timer);
  }, [available, expires, reload]);
  const ready = available && expires > Date.now();
  const go = () => ready && expires > Date.now() && confirm({
    request: { owner: person, action: 'cash-out', details: { coins, cashOutQuote: {
      currency: cur, usd: quote.usd, usdPerCoin: quote.usdPerCoin, expiresAt: quote.expiresAt,
    } } },
    title: `Get ${usdText(quote.usd)} for ${amountText(bank, cur, coins)}?`,
    picture: <BillPic usd={quote.usd} />,
    coin: cur,
    coins,
    lines: ['A certificate prints. Give it to a grown-up to get the money.'],
    confirmLabel: 'Yes, print it',
    doneTitle: `Cash out ${usdText(quote.usd)}`,
    renderResult: (r) => r?.state === 'pending-approval'
      ? <p className="bank-sheet__line">A grown-up needs to approve this before it prints.</p>
      : <p className="bank-sheet__line">Your certificate{r?.certificate?.usd != null ? ` for ${usdText(r.certificate.usd)}` : ''} is printing. Take it from the printer.</p>,
  });

  const certs = (bank.instruments || []).filter((i) => i.kind === 'certificate');
  return (
    <div className="bank-screen bank-cashout">
      <ScreenHead title="Get dollars" onBack={onBack} />
      <article className="bank-split">
        <div className="bank-split__controls">
          {limits && !empty && (
            <div className="bank-split__amount">
              <h3 className="bank-card__title">How many {coinWord(bank, cur)}?</h3>
              <Stepper label="Coins to cash out" value={coins} min={minCoins} max={max} onChange={n => { if (!confirming) setCoins(n); }} />
              <p className="bank-picker__why">{minCoins} is the least that gets dollars. You can use up to {max}.</p>
            </div>
          )}
        </div>
        <DataSlot componentId="CashOut" regionId="quote" timing={timing} name="cash-out price"
          className="bank-split__picture" aria-live="polite" outcome={state} placeholder={QuoteShape}
          onRetry={reload} refreshing={!!quote && loading} refreshFailed={!!quote && !!error}
          empty={!active ? 'reserve' : max < 1 ? <Empty>You have no earned {currencyName(bank, cur).toLowerCase()} to cash out yet.</Empty>
            : <Empty>You need at least {minCoins} earned {currencyName(bank, cur).toLowerCase()} to cash out.</Empty>}>
          {quote && <>
            <div className="bank-stage bank-trade">
              <div className="bank-trade__side"><StackPic amount={coins} currency={cur} /><Amount currency={cur} n={coins} name={currencyName(bank, cur)} /></div>
              <IconArrowRight className="bank-trade__arrow" stroke={2.5} aria-hidden="true" />
              <div className="bank-trade__side"><BillPic usd={quote.usd} /><strong className="bank-trade__usd" role="status">{usdText(quote.usd)}</strong></div>
            </div>
            <Button variant="primary" className="bank-primary" disabled={!ready} onClick={go}>Get {usdText(quote.usd)} for {amountText(bank, cur, coins)}</Button>
          </>}
        </DataSlot>
      </article>
      {certs.length > 0 && (
        <>
          <h3 className="bank-ask">Certificates waiting to be paid</h3>
          <ul className="bank-list">
            {certs.map((c) => <li key={c.id}>{c.title || 'Certificate'}: {usdText(c.amount?.usd)}{c.expiresAt ? ` · use by ${dayText(c.expiresAt)}` : ''}</li>)}
          </ul>
        </>
      )}
    </div>
  );
}

function QuoteShape() {
  return (
    <div aria-hidden="true">
      <div className="bank-stage bank-trade">
        <Skeleton width="35%" height="8em" />
        <Skeleton width="35%" height="8em" />
      </div>
      <SkeletonText center width="75%" />
    </div>
  );
}
