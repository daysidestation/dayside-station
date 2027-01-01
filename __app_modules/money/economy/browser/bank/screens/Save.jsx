/**
 * Save: put coins away for a set time and get extra back. Controls on the left;
 * on the right the jar holding the coins being saved, the extra coin on top,
 * and the day they come back (the server's preview). The bank never offers an
 * amount whose extra rounds to nothing: the least it lets a child save is the
 * least that earns one whole extra coin. Until the server has said what a plan
 * pays, the jar is drawn empty and there is no stepper and no button, so a
 * quick tap can never save coins that earn nothing; the button stays off until
 * the preview for the amount on screen is back. Open deposits can be taken out
 * early when the household allows it.
 */
import { useCallback, useState } from 'react';
import { useLoadingRegion } from '#frontend/lib/ui/useLoadingRegion.js';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';
import { useBankRead } from '../useBankRead.js';
import { Button } from '@/lib/ui/Button.jsx';
import { marketApi } from '../../market/marketApi.js';
import { Amount, Choices, Empty, ScreenHead, Stepper } from '../components.jsx';
import { JarPic } from '../pictures.jsx';
import { amountText, coinWord, currencyName, dayText, wholeCoins } from '../bankFormat.js';

const UNIT = { d: ['day', 'days'], w: ['week', 'weeks'], m: ['month', 'months'], y: ['year', 'years'] };
export function termText(term) {
  const m = /^(\d+)\s*([dwmy])$/i.exec(String(term || ''));
  if (!m) return term ? String(term) : '';
  const n = Number(m[1]); const [one, many] = UNIT[m[2].toLowerCase()];
  return `${n} ${n === 1 ? one : many}`;
}

/** The plan's own label, with its term only when the label doesn't already say it. */
export const planText = (o) => {
  const term = termText(o.term);
  return !term || String(o.label || '').includes(term) ? (o.label || term) : `${o.label} · ${term}`;
};

/**
 * The least amount whose extra is one whole coin, from a preview's ratio
 * (extra per coin saved), never below the plan's own minimum.
 */
export function leastForExtra(perCoin, planMin = 1) {
  if (!(perCoin > 0)) return planMin;
  return Math.max(planMin, Math.ceil((1 - 1e-9) / perCoin));
}

const canBreak = (ew) => !!ew && ew !== 'none' && ew.mode !== 'none' && ew.mode !== 'forbidden' && ew.allowed !== false;

export default function Save({ bank, person, confirm, onBack }) {
  const offers = bank.depositOffers || [];
  const [offerId, setOfferId] = useState(offers[0]?.id || null);
  const offer = offers.find((o) => o.id === offerId) || offers[0] || null;
  const have = wholeCoins(bank.balances?.[offer?.currency] ?? 0);
  // Extra per coin saved, learned from the server's first preview for each
  // plan (0 when the plan pays nothing). Unknown until then.
  const [rate, setRate] = useState(null);
  const learned = rate?.offer === offer && rate?.person === person;
  const planMin = Math.max(1, offer?.min ?? 1);
  const min = leastForExtra(learned ? rate.perCoin : 0, planMin);
  const max = Math.min(have, offer?.max ?? Infinity);
  const [want, setAmount] = useState(planMin);
  const amount = Math.max(min, Math.min(want, max));
  const enough = !!offer && max >= min;
  const read = useCallback(() => marketApi.previewDeposit(person, offer.id, amount), [person, offer, amount]);
  const { data: current, outcome, reload } = useBankRead(enough ? read : null, amount === planMin ? 0 : 300);
  // Recalculate the minimum before committing a preview for a smaller amount.
  if (current && !learned) {
    setRate({ offer, person, perCoin: Math.max(0, Number(current.interestAtMaturity) || 0) / amount });
  }
  // Learning a higher minimum can require two requests for one selection.
  // End that wait only when the usable preview (or insufficient balance) is known.
  const previewOutcome = enough ? outcome : 'empty';
  const timing = useLoadingRegion('Save', 'preview', previewOutcome, 'api', false,
    JSON.stringify([person, offer?.id, want]));
  const extra = wholeCoins(current?.interestAtMaturity ?? 0);
  const ready = enough && learned && !!current && (extra > 0 || rate.perCoin === 0);
  const cur = offer?.currency || 'gold';
  const back = current?.maturesAt ? dayText(current.maturesAt) : null;
  const paused = !!bank.paused;

  const save = () => ready && confirm({
    request: { owner: person, action: 'deposit', details: { offerId: offer.id, amount } },
    title: `Save ${amountText(bank, cur, amount)}?`,
    picture: <JarPic amount={amount} extra={extra} currency={cur} />,
    coin: cur,
    coins: amount,
    lines: [back
      ? `They come back on ${back}${extra > 0 ? `, with ${amountText(bank, cur, extra)} extra` : ''}.`
      : `They come back in ${termText(offer.term)}.`],
    confirmLabel: 'Yes, save them',
    doneTitle: 'Saved! Your coins are growing.',
    renderResult: () => <p className="bank-sheet__line">{back ? `Come back on ${back} to see them.` : 'Watch them grow.'}</p>,
  });
  const takeOut = (d) => confirm({
    request: { owner: person, action: 'deposit-break', details: { depositId: d.id } },
    title: 'Take your savings out early?',
    picture: <JarPic amount={wholeCoins(d.balance)} currency={d.currency} />,
    coin: d.currency, flow: 'gain',
    lines: [d.earlyWithdrawal?.forfeit === 'interest' ? 'You get your coins back, but not the extra.' : 'You get your coins back now.'],
    confirmLabel: 'Yes, take them out',
    doneTitle: 'Your coins are back!',
    renderResult: (r) => <p className="bank-sheet__line">{r?.returned != null ? `${amountText(bank, d.currency, wholeCoins(r.returned))} are back in your bank.` : 'Your coins are back in your bank.'}</p>,
  });

  return (
    <div className="bank-screen bank-save">
      <ScreenHead title="Save" onBack={onBack} />
      {(bank.deposits || []).length > 0 && (
        <div className="bank-cards">
          {bank.deposits.map((d) => (
            <article key={d.id} className="bank-card bank-card--pic" data-testid={`deposit-${d.id}`}>
              <JarPic amount={wholeCoins(d.balance)} currency={d.currency} />
              <div>
                <h3 className="bank-card__title"><Amount currency={d.currency} n={wholeCoins(d.balance)} name={currencyName(bank, d.currency)} /></h3>
                <p className="bank-card__label">Back on {dayText(d.maturesAt)}</p>
                {canBreak(d.earlyWithdrawal) && <Button variant="secondary" disabled={paused} onClick={() => takeOut(d)}>Take out early</Button>}
              </div>
            </article>
          ))}
        </div>
      )}
      {offers.length === 0 ? <Empty>There is no way to save right now.</Empty> : (
        <article className="bank-split">
          <div className="bank-split__controls">
            <h3 className="bank-card__title">How long?</h3>
            <Choices label="Savings plan" value={offer?.id} onChange={setOfferId}
              options={offers.map((o) => ({ value: o.id, label: termText(o.term) || planText(o), aria: planText(o) }))} />
            {enough ? learned && (
              <div className="bank-split__amount">
                <h3 className="bank-card__title">How many {coinWord(bank, cur)}?</h3>
                <Stepper label="Coins to save" value={amount} min={min} max={max} onChange={setAmount} />
                {min > planMin
                  ? <p className="bank-picker__why">{min} is the least that earns an extra coin.</p>
                  : <p className="bank-picker__why">{min} is the least this plan takes.</p>}
              </div>
            ) : (
              <p className="bank-why">Save at least {amountText(bank, cur, min)} to earn an extra one. You have {have}.</p>
            )}
          </div>
          <div className="bank-split__picture" aria-live="polite">
            <div className="bank-stage"><JarPic amount={enough && learned ? amount : 0} extra={enough && learned ? extra : 0} currency={cur} /></div>
            <DataSlot timing={timing} empty="reserve"
              className="bank-save-preview" name="savings preview" outcome={previewOutcome} onRetry={reload} placeholder={SavingsShape}>
              {back && (
                <p className="bank-split__caption" role="status">
                  On {back} you get <Amount currency={cur} n={amount} name={currencyName(bank, cur)} /> back
                  {extra > 0 && <> plus <strong className="bank-split__extra"><Amount currency={cur} n={extra} name={currencyName(bank, cur)} /> extra</strong></>}
                </p>
              )}
            </DataSlot>
            {(!enough || !learned) && <div className="bank-save-space" aria-hidden="true" />}
            {enough && learned && <Button variant="primary" className="bank-primary" disabled={!ready} onClick={save}>Save {amountText(bank, cur, amount)}</Button>}
          </div>
        </article>
      )}
    </div>
  );
}

function SavingsShape() {
  return (
    <div className="bank-split__caption" aria-hidden="true">
      <SkeletonText center width="80%" />
      <SkeletonText center width="60%" />
    </div>
  );
}
