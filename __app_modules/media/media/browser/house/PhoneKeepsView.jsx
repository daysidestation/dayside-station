// house/PhoneKeepsView.jsx
// What is on a phone (ops:docs/superpowers/specs/2026-11-26-phone-downloads-lifecycle.md §3.2, §3.7, §3.8):
// the install in use first, with its connection, its room ("1.2 GB kept · 4 GB limit · 15 GB free on
// phone") and the items it keeps (largest first) with size and state; "Kept automatically" on
// what the phone kept while listening (§3.10, in the item's status line); kept artists and
// authors as a group with their units under it and Remove all (§3.11); Remove per item; the
// keeps still waiting for it (with the time asked and Cancel); its refusals. Earlier installs
// follow: the ones that still hold something with what they hold, the ones gone for 30 days,
// and the rest counted in one line. Reads through PhoneKeepsProvider, so it refreshes only
// while shown.
import React, { useEffect, useState } from 'react';
import { Button, Title } from '@mantine/core';
import { IconArrowLeft, IconDeviceMobile, IconDownload, IconMusic } from '@tabler/icons-react';
import { Callout } from '@/lib/ui/Callout.jsx';
import Skeleton from '@/lib/ui/Skeleton.jsx';
import { LoadingState, StateMessage } from '@/lib/ui/states.jsx';
import { usePhoneKeeps, useWatchPhoneKeeps } from "../cast/usePhoneKeeps.jsx";
import { phonePage, formatBytes, KEEP_PROBLEM_STATES } from "../cast/phoneKeeps.js";
import { useNav } from "../shell/NavProvider.jsx";
import { PlainButton } from "../shared/PlainButton.jsx";
import { clockTime } from "./houseCopy.js";
import mediaLog from "../logging/mediaLog.js";
import "./House.scss";

/** The display route for an item's picture; null for an id with no source. */
function coverSrc(contentId) {
  const [source, ...rest] = String(contentId ?? '').split(':');
  if (!source || rest.length === 0) return null;
  return `/api/v1/display/${encodeURIComponent(source)}/${rest.join(':').split('/').map(encodeURIComponent).join('/')}`;
}

/** The item's picture, or the sign for a kept item when it has none. */
function Cover({ contentId }) {
  const [failed, setFailed] = useState(false);
  const src = coverSrc(contentId);
  if (!src || failed) return <span className="keeps-cover keeps-cover--none" aria-hidden><IconMusic size={20} /></span>;
  return <img className="keeps-cover" src={src} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

const dayOf = (iso) => (iso ? clockTime(iso).replace(/,? \d{1,2}:\d{2}.*$/, '') : null);

export function PhoneKeepsView({ deviceId }) {
  const { phones, views, run, refresh } = usePhoneKeeps();
  useWatchPhoneKeeps(null, { always: true });
  const { pop, push, backDestination } = useNav();
  const phone = phones.find((p) => p.id === deviceId) ?? { id: deviceId, name: deviceId };
  const view = views[deviceId];
  const page = phonePage(phone, view);
  useEffect(() => { mediaLog.phoneKeepsPageShown?.({ deviceId }); }, [deviceId]);

  const head = (status) => (
    <header className="keeps-head">
      <Button variant="subtle" color="gray" size="compact-sm" className="keeps-back house-action" leftSection={<IconArrowLeft size={16} aria-hidden />}
        data-testid="phone-keeps-back" onClick={() => pop()}>
        {backDestination ?? 'Devices'}
      </Button>
      <Title order={1}>On {page.name}</Title>
      {status}
    </header>
  );
  const frame = (children) => (
    <section className="keeps-view" aria-label={`What is on ${page.name}`} data-testid="phone-keeps-view">{children}</section>
  );

  if (!view) {
    return frame(
      <>
        {head(
          <p className="keeps-status">
            <span data-testid="phone-keeps-loading">Asking home what {page.name} keeps…</span>
            <Button variant="subtle" size="compact-sm" className="house-action" onClick={() => refresh()}>Retry</Button>
          </p>,
        )}
        <LoadingState label={`what ${page.name} keeps`} className="keeps-loading">
          {[0, 1, 2].map((i) => (
            <div key={i} className="keeps-item keeps-item--loading">
              <Skeleton height={56} width={56} radius="sm" />
              <div className="keeps-item-text"><Skeleton height={16} width={`${62 - i * 12}%`} /><Skeleton height={12} width="30%" /></div>
            </div>
          ))}
        </LoadingState>
      </>,
    );
  }

  const live = page.installs.filter((i) => !i.gone);
  // The install in use; with none marked, the one heard from last.
  const inUse = live.filter((i) => i.current);
  const now = inUse.length ? inUse : live.slice().sort((a, b) => Date.parse(b.lastPollAt ?? 0) - Date.parse(a.lastPollAt ?? 0)).slice(0, 1);
  const earlier = page.installs.filter((i) => !now.includes(i));
  const holding = earlier.filter((i) => !i.gone && i.items.length > 0);
  const gone = earlier.filter((i) => i.gone);
  const idle = earlier.filter((i) => !i.gone && i.items.length === 0);
  const idleLast = idle.map((i) => i.lastPollAt).filter(Boolean).sort().pop();
  const first = now[0];
  const remove = (install, it) => run(`unkeepOn:${deviceId}@${install.installId}`, { id: it.contentId ?? it.id, title: it.title });
  const open = (it) => push('detail', { contentId: it.contentId });

  const items = (install) => (
    <ul className="keeps-items">
      {install.groups.map((g) => (
        <li key={g.id} className="keeps-group" data-testid="phone-keeps-group" data-group={g.id}>
          <div className="keeps-group-head">
            <div className="keeps-item-text">
              <span className="keeps-item-title">{g.title}</span>
              <span className="keeps-item-line" data-testid="phone-keeps-group-line">{g.line}</span>
            </div>
            <Button size="compact-sm" variant="subtle" color="gray" className="house-action" data-testid="phone-keeps-group-remove"
              onClick={() => remove(install, g)}>Remove all</Button>
          </div>
          <ul className="keeps-items keeps-items--units">
            {g.units.map((it) => <KeptRow key={it.contentId} it={it} onOpen={open} onRemove={() => remove(install, it)} />)}
          </ul>
        </li>
      ))}
      {install.loose.map((it) => <KeptRow key={it.contentId} it={it} onOpen={open} onRemove={() => remove(install, it)} />)}
    </ul>
  );

  const status = first && (
    <p className="keeps-status" data-live={first.live || undefined}>
      <span className="keeps-dot" aria-hidden />
      <span className="keeps-status-state">{first.live ? 'Connected now' : 'Not connected'}</span>
      <span>{[first.model, first.lastPollAt ? `last report ${clockTime(first.lastPollAt)}` : null].filter(Boolean).join(', ')}</span>
    </p>
  );

  return frame(
    <>
      {head(status)}
      {page.storeUnavailable && (
        <Callout tone="danger" data-testid="phone-keeps-store">Home cannot save keep requests right now; new ones will fail until it can.</Callout>
      )}
      {page.installs.length === 0 && (
        <StateMessage state="empty" className="keeps-none" data-testid="phone-keeps-none" icon={<IconDeviceMobile size={28} aria-hidden />}
          title={`${page.name} has not been seen yet.`} detail="Open the app on the phone. What it keeps shows here once it checks in.">
          <Button variant="default" size="compact-sm" className="house-action" onClick={() => refresh()}>Check again</Button>
        </StateMessage>
      )}
      <div className="keeps-cols">
        {(now.length > 0 || page.waiting.length > 0 || page.refused.length > 0) && (
          <div className="keeps-col">
            {page.waiting.length > 0 && (
              <section className="keeps-section" data-testid="phone-keeps-waiting">
                <Title order={2}>Waiting for {page.name}</Title>
                <ul className="keeps-items">
                  {page.waiting.map((w) => (
                    <li key={w.commandId} className="keeps-item" data-testid="phone-keeps-waiting-row">
                      <Cover contentId={w.contentId} />
                      <span className="keeps-item-text">
                        <span className="keeps-item-title">{w.command === 'unkeep' ? 'Remove' : 'Keep'} {w.title ?? w.contentId}{w.asked ? ` · asked ${w.asked}` : ''}{w.handedOver ? ' · sent' : ''}</span>
                      </span>
                      {!w.handedOver && (
                        <Button size="compact-sm" variant="subtle" className="house-action" data-testid="phone-keeps-cancel"
                          onClick={() => run(`cancelKeepOn:${deviceId}#${w.commandId}`, { id: w.contentId, title: w.title })}>Cancel</Button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {page.refused.length > 0 && (
              <section className="keeps-section" data-testid="phone-keeps-refused">
                <Title order={2}>Refused</Title>
                <ul className="keeps-items">
                  {page.refused.map((r) => (
                    <li key={`${r.contentId}@${r.installId ?? ''}`} className="keeps-refusal">{page.name} refused {r.contentId}: {r.reason}</li>
                  ))}
                </ul>
              </section>
            )}
            {now.map((install) => (
              <section key={install.installId} className="keeps-section" data-testid="phone-keeps-install">
                <div className="keeps-section-head">
                  <Title order={2}>Kept on it now</Title>
                  {install.items.length > 0 && <span className="keeps-space" data-testid="phone-keeps-space">{install.space}</span>}
                </div>
                {install.items.length > 0 ? items(install) : (
                  <div className="keeps-empty">
                    <span className="keeps-empty-icon" aria-hidden><IconDownload size={20} /></span>
                    <div className="keeps-item-text">
                      <span className="keeps-item-title">Nothing kept.</span>
                      <span className="keeps-item-line" data-testid="phone-keeps-space">
                        {install.freeBytes || install.limitBytes ? `${install.space}. ` : ''}To keep an album, a playlist or a book, open its menu and choose Keep on {page.name}.
                      </span>
                      <PlainButton className="keeps-link" onClick={() => push('browse', {})}>Browse the library</PlainButton>
                    </div>
                  </div>
                )}
              </section>
            ))}
          </div>
        )}
        {earlier.length > 0 && (
          <div className="keeps-col">
            <section className="keeps-section">
              <Title order={2}>{holding.length ? 'Left by earlier installs' : 'Earlier installs'}</Title>
              {holding.map((install) => (
                <div key={install.installId} className="keeps-install" data-testid="phone-keeps-install">
                  <p className="keeps-install-line">
                    {[install.model || 'This phone', install.live ? 'connected' : null,
                      install.lastPollAt ? `last seen ${dayOf(install.lastPollAt)}` : null].filter(Boolean).join(', ')}
                    <span className="keeps-space" data-testid="phone-keeps-space">{install.space}</span>
                  </p>
                  {items(install)}
                </div>
              ))}
              {gone.map((install) => (
                <p key={install.installId} className="keeps-install-line" data-testid="phone-keeps-install" data-gone>
                  <span className="keeps-gone" data-testid="phone-keeps-gone">{install.model || 'This phone'}, gone</span>
                  {' '}Not seen for 30 days (last {install.lastPollAt ? new Date(install.lastPollAt).toLocaleDateString() : 'unknown'}). A new install takes over what waited for it.
                </p>
              ))}
              {idle.length > 0 && (
                <p className="keeps-install-line" data-testid="phone-keeps-idle">
                  {idle.length} {holding.length || gone.length ? 'more ' : ''}{idle.length === 1 ? 'install' : 'installs'}{idleLast ? `, last seen ${dayOf(idleLast)}` : ''}, kept nothing.
                </p>
              )}
            </section>
          </div>
        )}
      </div>
    </>,
  );
}

/** One kept item (a unit of a group, or one on its own) with its picture, state and Remove. */
function KeptRow({ it, onOpen, onRemove }) {
  return (
    <li className="keeps-item" data-testid="phone-keeps-item" data-state={it.state} data-auto={it.auto || undefined}>
      <Cover contentId={it.contentId} />
      <span className="keeps-item-text">
        <PlainButton className="keeps-item-title" onClick={() => onOpen(it)}>{it.title ?? it.contentId}</PlainButton>
        <span className={`keeps-item-line${KEEP_PROBLEM_STATES.has(it.state) ? ' house-tone--failed' : ''}`}>
          {[it.status.line, it.state !== 'ready' && it.bytes ? formatBytes(it.bytes) : null, it.finished ? 'Finished' : null].filter(Boolean).join(' · ')}
        </span>
      </span>
      {it.state !== 'removing' && (
        <Button size="compact-sm" variant="subtle" color="gray" className="house-action" data-testid="phone-keeps-remove" onClick={onRemove}>Remove</Button>
      )}
    </li>
  );
}

export default PhoneKeepsView;
