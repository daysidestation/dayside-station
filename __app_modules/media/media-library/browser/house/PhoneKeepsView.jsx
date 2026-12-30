// house/PhoneKeepsView.jsx
// What is on a phone (ops:docs/superpowers/specs/2026-11-26-phone-downloads-lifecycle.md §3.2, §3.7, §3.8):
// the install in use first, with its connection, its room ("1.2 GB kept · 4 GB limit · 15 GB free on
// phone") and the items it keeps (largest first) with size and state; "Kept automatically" on
// what the phone kept while listening (§3.10, in the item's status line); kept artists and
// authors as a group with their units under it and Remove all (§3.11); Remove per item; the
// keeps still waiting for it (with the time asked and Cancel); its refusals. Earlier installs
// follow: the ones that still hold something with what they hold, the ones gone for 30 days,
// and the rest counted in one line. Beside it (under it on a phone): how keeping works in
// three steps and the library's music and book areas, each opening in Browse; while there is
// nothing to list (the first read, a phone never seen, nothing kept) the steps lead the page.
// On a wide window the page is a pane beside the house's devices (house/KeepsDeviceList.jsx),
// so the way back, the other phones and every Remote stay in reach in every state.
// Reads through PhoneKeepsProvider, so it refreshes only while shown.
import React, { useContext, useEffect, useMemo, useState } from 'react';
import { Button, Title } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconArrowLeft, IconBook, IconChevronRight, IconDownload, IconLayoutGrid, IconMusic } from '@tabler/icons-react';
import { Callout } from '@/lib/ui/Callout.jsx';
import { DataSlot, Skeleton, SkeletonText, dataOutcome } from '@/lib/ui';
import { useApiResource } from '@/lib/hooks/useApiResource.js';
import { usePhoneKeeps, useWatchPhoneKeeps } from "../cast/usePhoneKeeps.jsx";
import { phonePage, formatBytes, KEEP_PROBLEM_STATES } from "../cast/phoneKeeps.js";
import { useDeviceMissing } from '../fleet/useDeviceMissing.js';
import { NotFoundView } from '../shell/NotFoundView.jsx';
import { useNav } from "../shell/NavProvider.jsx";
import { SearchLauncherContext } from "../shell/SearchLauncherContext.js";
import { findAreas } from "../browse/findAreas.js";
import { ArtCollection } from "../shared/ArtCollection.jsx";
import { ArtFrame, ArtShape } from "../shared/ArtFrame.jsx";
import { PlainButton } from "../shared/PlainButton.jsx";
import { WaitSlot, useEnded } from "../shared/waits.jsx";
import { LIST_WAIT_MS } from "../fleet/useConnection.js";
import { clockTime } from "./houseCopy.js";
import { KeepsDeviceList, useKeepsDevices } from "./KeepsDeviceList.jsx";
import mediaLog from "../logging/mediaLog.js";
import "./House.scss";

/** The display route for an item's picture; null for an id with no source. */
function coverSrc(contentId) {
  const [source, ...rest] = String(contentId ?? '').split(':');
  if (!source || rest.length === 0) return null;
  return `/api/v1/display/${encodeURIComponent(source)}/${rest.join(':').split('/').map(encodeURIComponent).join('/')}`;
}

/** A kept item with its picture; the phone reports no shape, so every one stands whole in a square. */
const pictured = (it) => ({ ...it, id: it.contentId, thumbnail: coverSrc(it.contentId) });
const Cover = ({ it }) => <ArtFrame item={pictured(it)} icon={IconMusic} />;

const CONFIG_PATH = 'api/v1/media/config';
// The areas a phone keeps from: music and books (the Find section's kinds).
const AREA_ICONS = { music: IconMusic, book: IconBook, books: IconBook };

/**
 * How a keep gets onto the phone, in the order it happens. `brief` (a phone that already
 * lists something) says it in two sentences: the list above shows the rest.
 */
function HowToKeep({ name, brief = false }) {
  const steps = [
    ['Choose what to keep', `Open the menu of an album, a playlist or a book and choose Keep on ${name}.`],
    [`${name} picks it up`, 'An open app takes it at once. A closed one checks in within 15 minutes.'],
    ['It downloads to the phone', 'Its progress and size show on this page, with Remove beside it.'],
  ];
  if (brief) {
    return (
      <section className="keeps-section keeps-how" aria-labelledby="phone-keeps-how-title" data-testid="phone-keeps-how" data-brief>
        <Title order={2} id="phone-keeps-how-title">Keeping something on {name}</Title>
        <p className="keeps-item-line keeps-how-brief">{steps[0][1]} {steps[1][1]}</p>
      </section>
    );
  }
  return (
    <section className="keeps-section keeps-how" aria-labelledby="phone-keeps-how-title" data-testid="phone-keeps-how">
      <Title order={2} id="phone-keeps-how-title">Keeping something on {name}</Title>
      <ol className="keeps-items">
        {steps.map(([title, line], i) => (
          <li key={title} className="keeps-step">
            <span className="keeps-step-n" aria-hidden>{i + 1}</span>
            <span className="keeps-item-text">
              <span className="keeps-step-title">{title}</span>
              <span className="keeps-item-line">{line}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The areas before they are known. */
export function AreasShape() {
  return (
    <ul className="keeps-items" aria-hidden="true">
      {['4em', '6em', '7em'].map((width) => (
        <li key={width}><div className="keeps-area"><Skeleton circle height="1.125rem" /><SkeletonText width={width} /></div></li>
      ))}
    </ul>
  );
}

/** The library's music and book areas, each opening in Browse (or the search narrowed to it), then Browse itself. */
function LibraryAreas() {
  const { push, goToArea } = useNav();
  const launcher = useContext(SearchLauncherContext);
  const config = useApiResource(CONFIG_PATH, { label: 'Media search scopes' });
  const areas = useMemo(() => findAreas(config.data?.searchScopes).filter((area) => AREA_ICONS[area.icon]), [config.data]);
  const browse = () => (goToArea ? goToArea('catalog') : push('catalog', {}));
  const open = (area) => {
    if (area.action.kind === 'browse') push('catalog', { path: area.action.path, label: area.action.label });
    else if (launcher?.openSearchIn) launcher.openSearchIn(area.action.scopeKey);
    else browse();
  };
  return (
    <section className="keeps-section keeps-areas" aria-labelledby="phone-keeps-areas-title" data-testid="phone-keeps-areas">
      <Title order={2} id="phone-keeps-areas-title">Music and books in the library</Title>
      <WaitSlot name="the areas" placeholder={AreasShape} onRetry={config.reload} outcome={dataOutcome({ ...config, isEmpty: () => areas.length === 0 })}>
      <ul className="keeps-items">
        {areas.map((area) => {
          const Icon = AREA_ICONS[area.icon];
          return (
            <li key={area.key}>
              <PlainButton className="keeps-area" data-testid={`phone-keeps-area-${area.key}`} onClick={() => open(area)}>
                <Icon size={18} stroke={1.6} aria-hidden /><span>{area.label}</span><IconChevronRight size={16} aria-hidden />
              </PlainButton>
            </li>
          );
        })}
      </ul>
      </WaitSlot>
      {/* The way to the whole catalog waits for nothing. */}
      <ul className="keeps-items">
        <li>
          <PlainButton className="keeps-area keeps-area--all" data-testid="phone-keeps-browse" onClick={browse}>
            <IconLayoutGrid size={18} stroke={1.6} aria-hidden /><span>Browse the catalog</span><IconChevronRight size={16} aria-hidden />
          </PlainButton>
        </li>
      </ul>
    </section>
  );
}

const dayOf = (iso) => (iso ? clockTime(iso).replace(/,? \d{1,2}:\d{2}.*$/, '') : null);

/** What one phone keeps. A phone the house does not have says so. */
export function PhoneKeepsView({ deviceId }) {
  return useDeviceMissing(deviceId) ? <NotFoundView /> : <PhonePage deviceId={deviceId} />;
}

function PhonePage({ deviceId }) {
  const { phones, devicesKnown, listFailed, views, failures, run, refresh } = usePhoneKeeps();
  useWatchPhoneKeeps(null, { always: true });
  const { pop, push, backDestination, nameEntry } = useNav();
  const phone = phones.find((p) => p.id === deviceId) ?? { id: deviceId, name: deviceId };
  const view = views[deviceId];
  const page = phonePage(phone, view);
  // Nothing is known of it yet: it is being asked, or the devices, the phone or its answer are missing.
  const [asking, setAsking] = useState(null);
  const ask = () => {
    const mine = {};
    setAsking(mine);
    return refresh(deviceId).finally(() => setAsking((current) => (current === mine ? null : current)));
  };
  const failed = failures[deviceId];
  const missing = devicesKnown && !phones.some((p) => p.id === deviceId);
  const ended = useEnded(dataOutcome({ data: view, loading: !!asking, error: listFailed || missing || failed }), ask, { of: deviceId, limit: LIST_WAIT_MS });
  const knownName = phones.find((p) => p.id === deviceId)?.name;
  useEffect(() => { nameEntry?.(knownName); }, [nameEntry, knownName]);
  useEffect(() => { mediaLog.phoneKeepsPageShown?.({ deviceId }); }, [deviceId]);
  // A wide window has room for the house's devices beside the phone; the way back heads that list.
  const devices = useKeepsDevices();
  const beside = useMediaQuery('(min-width: 1280px)') === true && !!devices;
  // A phone that lists something keeps the how-to short: the list is what the page is for.
  const narrow = useMediaQuery('(max-width: 640px)') === true;

  const back = (
    <Button variant="subtle" color="gray" size="compact-sm" className="keeps-back house-action" leftSection={<IconArrowLeft size={16} aria-hidden />}
      data-testid="phone-keeps-back" onClick={() => pop()}>
      {backDestination}
    </Button>
  );
  const head = (status) => (
    <header className="keeps-head">
      {!beside && back}
      <Title order={1}>On {page.name}</Title>
      {status}
    </header>
  );
  // Main column: what the phone holds. Side column: how to keep something and where to find it.
  // With nothing to list the steps lead the main column, so the page is never a line on an empty sheet.
  const frame = (status, main, { sparse = false, notice = null } = {}) => (
    <section className="keeps-view" aria-label={`What is on ${page.name}`} data-testid="phone-keeps-view" data-beside={beside || undefined}>
      {beside && <KeepsDeviceList devices={devices} deviceId={deviceId}>{back}</KeepsDeviceList>}
      <div className="keeps-pane">
        {head(status)}
        {notice}
        <div className="keeps-cols" data-sparse={sparse || undefined}>
          <div className="keeps-col keeps-main" data-sparse={sparse || undefined}>
            {main}
            {sparse && <HowToKeep name={page.name} />}
          </div>
          <div className="keeps-col keeps-side">
            {!sparse && <HowToKeep name={page.name} brief={narrow} />}
            <LibraryAreas />
          </div>
        </div>
      </div>
    </section>
  );

  if (!view) {
    return frame(
      <p className="keeps-status">
        <span className="keeps-dot" aria-hidden />
        <span className="keeps-status-state" data-testid="phone-keeps-loading">
          {ended.outcome === 'loading' ? `Asking home what ${page.name} keeps…` : missing ? `${page.name} is not among the devices of this home.` : 'Home did not answer.'}
        </span>
      </p>,
      <DataSlot name={`what ${page.name} keeps`} outcome={ended.outcome} placeholder={KeptShape} onRetry={ended.retry} />,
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
  const open = (it) => push('item', { contentId: it.contentId });

  const items = (install) => (
    <ArtCollection as="ul" className="keeps-items" items={[...install.groups.flatMap((g) => g.units), ...install.loose].map(pictured)}>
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
    </ArtCollection>
  );

  // A phone never seen says so where a seen one says whether it is connected.
  const status = first ? (
    <p className="keeps-status" data-live={first.live || undefined}>
      <span className="keeps-dot" aria-hidden />
      <span className="keeps-status-state">{first.live ? 'Connected now' : 'Not connected'}</span>
      <span>{[first.model, first.lastPollAt ? `last report ${clockTime(first.lastPollAt)}` : null].filter(Boolean).join(', ')}</span>
    </p>
  ) : page.installs.length === 0 ? (
    <p className="keeps-status" data-testid="phone-keeps-none">
      <span className="keeps-dot" aria-hidden />
      <span className="keeps-status-state">{page.name} has not been seen yet.</span>
      <span>Open the app on the phone. What it keeps shows here once it checks in.</span>
      <PlainButton className="keeps-link" onClick={() => refresh(deviceId)}>Check again</PlainButton>
    </p>
  ) : null;

  const listed = page.waiting.length > 0 || page.refused.length > 0 || page.installs.some((i) => i.items.length > 0);
  return frame(status, (
    <>
      {page.waiting.length > 0 && (
        <section className="keeps-section" data-testid="phone-keeps-waiting">
          <Title order={2}>Waiting for {page.name}</Title>
          <ArtCollection as="ul" className="keeps-items" items={page.waiting.map(pictured)}>
            {page.waiting.map((w) => (
              <li key={w.commandId} className="keeps-item" data-testid="phone-keeps-waiting-row">
                <Cover it={w} />
                <span className="keeps-item-text">
                  <span className="keeps-item-title">{w.command === 'unkeep' ? 'Remove' : 'Keep'} {w.title ?? w.contentId}{w.asked ? ` · asked ${w.asked}` : ''}{w.handedOver ? ' · sent' : ''}</span>
                </span>
                {!w.handedOver && (
                  <Button size="compact-sm" variant="subtle" className="house-action" data-testid="phone-keeps-cancel"
                    onClick={() => run(`cancelKeepOn:${deviceId}#${w.commandId}`, { id: w.contentId, title: w.title })}>Cancel</Button>
                )}
              </li>
            ))}
          </ArtCollection>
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
                {(install.freeBytes || install.limitBytes) && (
                  <span className="keeps-item-line" data-testid="phone-keeps-space">{install.space}</span>
                )}
              </div>
            </div>
          )}
        </section>
      ))}
      {earlier.length > 0 && (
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
      )}
    </>
  ), {
    sparse: !listed,
    notice: (page.storeUnavailable || failed) && (
      <>
        {page.storeUnavailable && <Callout tone="danger" data-testid="phone-keeps-store">Home cannot save keep requests right now; new ones will fail until it can.</Callout>}
        {failed && <DataSlot name={`what ${page.name} keeps`} outcome="empty" refreshFailed onRetry={ask} data-testid="phone-keeps-stale" />}
      </>
    ),
  });
}

/** What a phone keeps, before it is known. */
export function KeptShape() {
  return (
    <div className="keeps-section" aria-hidden="true">
      <div className="keeps-section-head">
        <Title order={2}>Kept on it now</Title>
        <span className="keeps-space"><SkeletonText width="12em" /></span>
      </div>
      <ArtCollection as="ul" className="keeps-items" items={[]}>
        {Array.from({ length: 6 }, (_, i) => (
          <li key={i} className="keeps-item">
            <ArtShape />
            <span className="keeps-item-text">
              <span className="keeps-item-title"><SkeletonText width={i % 2 ? '9em' : '12em'} /></span>
              <span className="keeps-item-line"><SkeletonText width="8em" /></span>
            </span>
          </li>
        ))}
      </ArtCollection>
    </div>
  );
}

/** One kept item (a unit of a group, or one on its own) with its picture, state and Remove. */
function KeptRow({ it, onOpen, onRemove }) {
  return (
    <li className="keeps-item" data-testid="phone-keeps-item" data-state={it.state} data-auto={it.auto || undefined}>
      <Cover it={it} />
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
