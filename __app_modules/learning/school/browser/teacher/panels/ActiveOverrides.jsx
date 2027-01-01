import { useSchoolApi } from '../../runtime/useSchoolApi.js';
/**
 * ActiveOverrides — the complete override surface in ONE place (admin
 * advocacy #13): what is overridden right now, by whom, since when. Before
 * this panel, pass-overrides hid inside per-unit collapsed <details> in the
 * CurriculumBrowser and attestations lived on a per-learner Repair panel —
 * "what is overridden" meant expanding every unit for every kid.
 */

import { SkeletonText } from '#frontend/lib/ui';
import { usePanelFetch } from "../usePanelFetch.js";
import PanelFrame from "./PanelFrame.jsx";
import { curriculumTitles } from "../curriculumTitles.js";
import { teacherDate } from "../teacherDates.js";
import { useActorName } from "../useActorName.js";
import { labelize } from "../labelize.js";

function ActiveOverridesShape() {
  return (
    <div className="teacher-overrides__group" aria-hidden="true">
      <h3><SkeletonText width="12em" /></h3>
      <ul>
        {[0, 1].map(row => (
          <li key={row}><span><SkeletonText width="6em" /></span><span><SkeletonText width="8em" /></span></li>
        ))}
      </ul>
    </div>
  );
}

export default function ActiveOverrides({ kids = [] }) {
  const schoolApi = useSchoolApi();
  const nameFor = (id) => kids.find((k) => k.id === id)?.name ?? id;
  // Learners by the roster's kid names, grown-ups by the teacher roster's.
  const actorName = useActorName();
  const overrides = usePanelFetch(() => schoolApi.passOverrides(), { panel: 'active-overrides', policy: 'retain-absence' });
  const attestations = usePanelFetch(() => schoolApi.attestations(), { panel: 'active-attestations', policy: 'retain-absence' });
  const bypasses = usePanelFetch(() => schoolApi.programDayBypasses(), { panel: 'active-program-bypasses', policy: 'retain-absence', notFoundAs: 'unavailable' });
  const catalog = usePanelFetch(() => schoolApi.curriculumUnits(), { panel: 'active-overrides-catalog', notFoundAs: 'unavailable' });
  const titles = curriculumTitles(catalog.data?.units ?? []);

  // The current API returns `{ overrides: { [unitId]: percent|record } }`.
  // Keep accepting the earlier array projection so mixed-version installs
  // still show their active policy instead of incorrectly claiming "none".
  const overrideRows = Array.isArray(overrides.data)
    ? overrides.data
    : Object.entries(overrides.data?.overrides ?? {}).map(([unitId, value]) => (
      typeof value === 'object' && value !== null ? { unitId, ...value } : { unitId, percent: value }
    ));
  const attestationRows = attestations.data?.entries ?? [];
  const bypassRows = bypasses.data?.active ?? [];
  const empty = !overrideRows.length && !attestationRows.length && !bypassRows.length;
  const sources = [overrides, attestations, bypasses];
  const state = sources.some(source => source.state === 'loading') ? 'loading'
    : sources.some(source => source.state === 'error') ? 'error'
      : empty ? 'empty' : 'ok';

  return (
    <PanelFrame componentId="ActiveOverrides" regionId="Active-overrides"
      title="Active overrides" className="teacher-overrides" placeholder={ActiveOverridesShape}
      state={state} resource={sources}
      retry={() => { overrides.retry(); attestations.retry(); bypasses.retry(); }}
      emptyCopy="Nothing is overridden right now — every bar and gate is as authored."
    >
      <div>
        {overrideRows.length > 0 && (
          <div className="teacher-overrides__group" data-testid="active-pass-overrides">
            <h3>Pass-criteria overrides</h3>
            <ul>
              {overrideRows.map((o) => (
                <li key={o.unitId}>
                  <span>{titles.lesson(o.unitId)}</span>
                  <span>
                    bar {o.percent}%
                    {o.setBy ? ` · by ${actorName(o.setBy)}` : ''}
                    {o.at ? ` · since ${teacherDate(o.at)}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {bypassRows.length > 0 && (
          <div className="teacher-overrides__group" data-testid="active-program-bypasses">
            <h3>Today&rsquo;s program bypasses</h3>
            <ul>
              {bypassRows.map((b) => (
                <li key={b.bypassId}>
                  <span>{nameFor(b.learnerId)} · {labelize(b.programId)}</span>
                  <span>
                    by {actorName(b.decidedBy)}
                    {b.decidedAt ? ` · ${teacherDate(b.decidedAt)}` : ''}
                    {b.reason ? ` — ${b.reason}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {attestationRows.length > 0 && (
          <div className="teacher-overrides__group" data-testid="active-attestations">
            <h3>Attested completions</h3>
            <ul>
              {attestationRows.map((a) => (
                <li key={a.id}>
                  <span>{nameFor(a.learnerId)} · {titles.lesson(a.unitId)}</span>
                  <span>by {actorName(a.attestedBy)}{a.at ? ` · ${teacherDate(a.at)}` : ''}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </PanelFrame>
  );
}
