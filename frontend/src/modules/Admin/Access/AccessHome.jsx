import React from 'react';
import { Link } from 'react-router-dom';
import { LoadingState } from '@/lib/ui';
import { HISTORY_PATH } from './accessLinks.js';
import { useAccessShell } from './AccessLayout.jsx';
import ModeControl from './ModeControl.jsx';
import { AccessProblem, Facts, policyNote } from './EntityPage.jsx';
import { reasonText, useAccessModel } from './useAccessModel.js';
import './Access.scss';

const LIVE = {
  enforced: 'Decided by the access rules.',
  judged: 'Checked by warnings. Nothing is refused.',
  open: 'Open. Nothing checks them.',
};

/** The Access overview: the mode, and what the policy shown is. Search, the lists, warnings and history are in the bar above it. */
export default function AccessHome() {
  const { data: model, loading, error, reload } = useAccessModel();
  const shell = useAccessShell();
  const note = policyNote(model);
  return <div className="access">
    <header className="access__head"><h1 className="access__title">Access</h1></header>
    {loading && !model ? <LoadingState label="the access model" rows={5} />
      : error || !model ? <AccessProblem error={error} what="The access model" onRetry={reload} />
        : <section className="access__status" aria-label="Mode and policy" id="mode">
          <ModeControl fallbackMode={model.mode} onChanged={() => { reload(); shell.reloadModel(); }} />
          <Facts rows={[
            ['Policy', <>{model.policyRevision == null ? <><span className="access__unknown-figure">?</span> <span className="access__row-extra">{reasonText(model.reasons?.roles ?? 'policy_unavailable')}</span></>
              : model.policySaved ? <>Saved, revision {model.policyRevision} <Link className="access__row-extra" to={HISTORY_PATH}>History</Link></>
                : 'Proposed. No policy has been saved yet.'}
            {/* What the policy shown means in this mode: the Policy row's own small print. */}
            {note && <span className="access__note" role="note">{note}</span>}</>],
            ['People', model.counts?.people == null ? null : model.rosterSaved ? 'Saved with the policy' : 'Read from each person’s profile, not saved with the policy.'],
            ['Live connections', LIVE[model.liveState] ?? model.liveState],
          ]} />
        </section>}
  </div>;
}
