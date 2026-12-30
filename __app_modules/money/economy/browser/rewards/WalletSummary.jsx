import { useEffect, useRef, useState } from 'react';
import { IconHourglassHigh } from '@tabler/icons-react';
import RewardIcon from './RewardIcon.jsx';
import chestSheet from './treasure-chests.svg?url';
import './RewardCollection.scss';

export const CHEST_OPEN_MS = 480;

/** Three CC0 SVG states, cropped from the original sheet; no wealth-dependent styling. */
export function TreasureChest({ open = false }) {
  return (
    <span className={`school-rewards-chest${open ? ' is-open' : ''}`} aria-hidden="true">
      {['44 109 148 150', '194 109 148 150', '349 109 148 150'].map((viewBox, index) => (
        <svg key={viewBox} className={`school-rewards-chest__frame school-rewards-chest__frame--${index}`} viewBox={viewBox} focusable="false">
          <image href={chestSheet} width="524.4095" height="372.04725" />
        </svg>
      ))}
    </span>
  );
}

const number = n => Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 6 }) : 'Unavailable';

/** Rewards show what is there: a zero is left out, while an unknown amount (null) still says so. */
export const some = amount => amount !== 0;

export function RewardAmount({ amount, unit }) {
  return <span>{number(amount)} {unit}</span>;
}

export function ExchangeValue({ stone, value }) {
  return <small className="ec-value">{stone || 'Gem'} · <RewardIcon type="gold" size="1.15em" /><RewardAmount amount={value} unit="Gold" /></small>;
}

export function RewardChest({ name, available, loading = false, onOpen, disabled, open = false }) {
  const [opening, setOpening] = useState(false);
  const timer = useRef(null);
  const latestOpen = useRef(onOpen);
  latestOpen.current = onOpen;
  useEffect(() => () => clearTimeout(timer.current), []);
  const finish = () => {
    if (timer.current == null) return;
    clearTimeout(timer.current);
    timer.current = null;
    setOpening(false);
    latestOpen.current?.();
  };
  const content = <>
    <TreasureChest open={open} />
    {available === undefined && loading && <span className="ec-balance is-loading" aria-hidden="true">
      <RewardIcon type="silver" size="2.8em" /><span><b>10</b> Silver</span>
    </span>}
    {available !== undefined && some(available) && <span className="ec-balance" aria-label="Available balance">
      <RewardIcon type="silver" size="2.8em" />
      <span><b>{number(available)}</b> Silver</span>
    </span>}
  </>;
  if (!onOpen) return <span className="ec-chest">{content}</span>;
  return <button type="button" className={'ec-chest school-rewards-door' + (opening ? ' is-opening' : '')}
    disabled={disabled} aria-disabled={opening || undefined}
    aria-label={`Open ${name ? name + "'s " : ''}rewards` + (available !== undefined && some(available) ? ` · ${number(available)} Silver available` : '')}
    onClick={() => {
      if (timer.current != null) return;
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return onOpen();
      setOpening(true);
      // A motion preference change can cancel the CSS animation without animationend.
      timer.current = setTimeout(finish, CHEST_OPEN_MS);
    }}
    onAnimationEnd={event => {
      if (opening && event.target.classList.contains('school-rewards-chest') && !event.pseudoElement) finish();
    }}>{content}</button>;
}

/** Silver a finished workout will pay once nothing can be added to it, and when. */
export function OnTheWay({ silver, unit = ' Silver' }) {
  if (!silver) return null;
  const at = new Date(silver.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return <small className="ec-onway"><IconHourglassHigh aria-hidden="true" />+{number(silver.amount)}{unit} at {at}</small>;
}

export function WalletSummary({ view }) {
  return <div className="ec-wallet"><RewardChest open available={view.wallet?.available ?? null} />
    <OnTheWay silver={view.learners?.find(row => row.learnerId === view.learnerId)?.onTheWay} /></div>;
}

export function WeeklySummary({ view }) {
  const pearls = view.goals?.some(g => g.state === 'indeterminate' || !Number.isFinite(g.awardedAmount))
    ? null : view.goals?.reduce((total, g) => total + g.awardedAmount, 0);
  // A jointly held Gem is still one winning contest. Only settlement prices the split.
  const gems = view.contests?.some(c => c.status === 'unknown' && !c.redacted)
    ? null : view.contests?.filter(c => c.holderIds.includes(view.learnerId)).length;
  const own = !view.actions?.includes('room.view');
  // Nothing spent yet: the balance beside it already says the same number.
  const silver = some(view.period?.earned) && view.period?.earned !== view.wallet?.available, showPearls = own && some(pearls), showGems = own && some(gems);
  if (!silver && !showPearls && !showGems) return null;
  return <div className="ec-weekly" aria-label="Weekly earnings">
    {silver && <small><RewardAmount amount={view.period?.earned} unit="Silver" /> earned</small>}
    {showPearls && <strong><RewardIcon type="pearls" /><RewardAmount amount={pearls} unit={pearls === 1 ? 'Pearl' : 'Pearls'} /></strong>}
    {showGems && <strong><RewardIcon type="gems" /><RewardAmount amount={gems} unit={gems === 1 ? 'Gem' : 'Gems'} /></strong>}
  </div>;
}

export function SettlementPreview({ settlement }) {
  if (!settlement || !(some(settlement.projected) || some(settlement.posted))) return null;
  return <div className="ec-deposit">
    {some(settlement.projected) && <span>{settlement.provisional ? 'Estimated deposit' : 'Weekly deposit'} · <RewardAmount amount={settlement.projected} unit="Gold" /></span>}
    {some(settlement.posted) && <span>Posted · <RewardAmount amount={settlement.posted} unit="Gold" /></span>}
  </div>;
}

// Only consume the host's authorized economy wallet, never the selected identity alone.
function history({ ledger, learnerId, identifiedLearnerId }) {
  return learnerId && learnerId === identifiedLearnerId && ledger?.userId === learnerId ? ledger.history : null;
}

function Legs({ row }) {
  return <span>{row.legs.map(({ currency, delta }) => (delta > 0 ? '+' : '') + number(delta) + ' ' + currency).join(' · ')}</span>;
}

const transactionKey = row => JSON.stringify([row.at, row.ids]);

export function TransactionHistory({ onSelect, ...props }) {
  const rows = history(props);
  if (!rows) return null;
  return <section className="ec-history"><h3>Coin history</h3>
    {!rows.length && <small>No transactions yet</small>}
    {rows.map(row => {
      const key = transactionKey(row);
      const Tag = onSelect ? 'button' : 'div';
      return <Tag key={key} data-transaction={key} {...(onSelect && { type: 'button', onClick: () => onSelect(key) })}>
        <span>{row.label}<small>{new Date(row.at).toLocaleDateString()}</small></span>
        <Legs row={row} />
      </Tag>;
    })}
  </section>;
}

export function TransactionDetail({ transaction, ...props }) {
  const rows = history(props);
  if (!rows) return null;
  const row = rows.find(item => transactionKey(item) === transaction);
  if (!row) return <p role="status">Transaction unavailable</p>;
  return <article><h3>{row.label}</h3><time dateTime={row.at}>{new Date(row.at).toLocaleString()}</time>
    <p>{row.detail || row.text}</p><Legs row={row} />
    <h4>Balance after</h4>
    {Object.entries(row.balanceAfter).map(([unit, amount]) => <p key={unit}><RewardAmount amount={amount} unit={unit} /></p>)}
  </article>;
}
