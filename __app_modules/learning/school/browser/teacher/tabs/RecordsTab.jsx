import { DataSlot, SkeletonText } from '#frontend/lib/ui';
import { dataOutcome } from '#frontend/lib/ui/dataOutcome.js';
import { HistoryShape, InsightsShape, ReportCardShape, PacingShape } from '../panels/shapes.jsx';
import { useSchoolApi } from '../../runtime/useSchoolApi.js';
/**
 * Records — grades, mastery, printouts (spec §4.2), learner + period scoped.
 * The evidence tree and tutor-insight views reuse the module's existing
 * presentational components (CurriculumHistoryOverview /
 * InstructionalInsightsOverview) — same read models, teacher-side chrome.
 */
import { useCallback, useMemo, useRef, useState } from 'react';

import { curriculumTitles } from "../curriculumTitles.js";
import { usePanelFetch } from "../usePanelFetch.js";
import PanelFrame from "../panels/PanelFrame.jsx";
import ReportCardView from "../panels/ReportCardView.jsx";
import FrozenHistory from "../panels/FrozenHistory.jsx";
import ClosePeriodPanel from "../panels/ClosePeriodPanel.jsx";
import PacingPanel from "../panels/PacingPanel.jsx";
import PeriodSelect from "../panels/PeriodSelect.jsx";
import { currentPeriodId } from "../panels/currentPeriodId.js";
import CurriculumHistoryOverview from "../../progress/CurriculumHistoryOverview.jsx";
import InstructionalInsightsOverview from "../../progress/InstructionalInsightsOverview.jsx";

function PeriodShape() {
  return <div className="teacher-reports__period" aria-hidden="true">
    Academic period
    <span className="teacher-period-select"><SkeletonText width="12em" /></span>
  </div>;
}

// These panels start only after the period has been chosen. Keep their
// normal footprint so the remaining reports stay at their jump targets.
function PeriodPanelSpace({ title, Shape }) {
  return <section className="teacher-panel" aria-hidden="true">
    <h2 className="teacher-panel__title">{title}</h2>
    <div className="ds-slot__held"><Shape /></div>
  </section>;
}

export default function RecordsTab({ learnerId }) {
  const schoolApi = useSchoolApi();
  const periods = usePanelFetch(() => schoolApi.periods(), { panel: 'periods' });
  const [selected, setPeriodId] = useState(null);
  const [frozenRefresh, setFrozenRefresh] = useState(0);
  const historyRef = useRef(null);
  const recordsRef = useRef(null);
  const periodList = useMemo(() => (Array.isArray(periods.data) ? periods.data : []), [periods.data]);
  const periodId = periodList.some(period => period.periodId === selected) ? selected : currentPeriodId(periodList);

  const history = usePanelFetch(
    () => schoolApi.progress({ learnerId, periodId: periodId ?? undefined }),
    {
      deps: [learnerId, periodId],
      panel: 'curriculum-history',
      // Tree-aware (advocacy B17): an ok payload whose tree has no roots and
      // no unscoped evidence is EMPTY — the quiet copy, never a blank card.
      isEmpty: (d) => !(d?.curriculumHistory?.roots ?? []).length
        && !(d?.curriculumHistory?.unscoped?.evidenceCount ?? 0),
    },
  );
  // Which periods are frozen, so the live card can say when its period is
  // closed instead of always reading DRAFT. Same read and refreshKey as
  // FrozenHistory: closing a period updates both.
  const frozen = usePanelFetch(() => (learnerId
    ? schoolApi.reportCardFrozen({ learnerId })
    : Promise.resolve({ ok: true, status: 200, data: [] })), {
    deps: [learnerId, frozenRefresh],
    panel: 'records-frozen',
  });
  const periodLabel = periodList.find((period) => period.periodId === periodId)?.label ?? periodId;
  const closed = Array.isArray(frozen.data) && frozen.data.some((rec) => rec?.periodId === periodId);
  const insights = usePanelFetch(
    () => schoolApi.instructionalInsights({ scopeType: 'learner', scopeId: learnerId }),
    {
      deps: [learnerId],
      panel: 'tutor-insights',
      nullAs: 'empty',
      isEmpty: (d) => !d || Object.values(d).every((v) => (Array.isArray(v) ? v.length === 0 : v == null)),
    },
  );
  // The history tree carries only ids (pure domain); the teacher page owns a
  // catalog read, so it can resolve authored titles the kid surface can't.
  const catalog = usePanelFetch(() => schoolApi.curriculumUnits(), { panel: 'records-catalog', notFoundAs: 'unavailable' });
  const resolveNodeTitle = useCallback((node) => {
    const catalogUnits = catalog.data?.units ?? [];
    if (!catalogUnits.length) return null;
    const titles = curriculumTitles(catalogUnits);
    if (node.kind === 'unit' || node.kind === 'lesson') {
      const title = titles.lesson(node.id);
      return title === 'Lesson title unavailable' ? null : title;
    }
    if (node.kind === 'course') {
      const title = titles.course(node.id);
      return title === 'Course title unavailable' ? null : title;
    }
    return null;
  }, [catalog.data?.units]);

  if (!learnerId) {
    return (
      <div className="teacher-tab teacher-tab--records">
        <p className="teacher-panel__empty">Pick a learner above to see their records.</p>
      </div>
    );
  }

  return (
    <div className="teacher-tab teacher-tab--records">
      <DataSlot componentId="RecordsTab" regionId="Periods" className="teacher-reports__selector"
        name="the academic periods" placeholder={PeriodShape} onRetry={periods.retry}
        outcome={dataOutcome({ data: periods.state === 'empty' ? [] : periods.data, loading: periods.state === 'loading', error: periods.error })}
        refreshing={periods.refreshing} refreshFailed={Boolean(periods.stale && periods.error)}
        empty={<p className="teacher-panel__empty">No academic periods configured — records are period-scoped.</p>}>
        <label className="teacher-reports__period" id="report-sections" tabIndex={-1}>
          Academic period
          <PeriodSelect periods={periodList} value={periodId} onChange={setPeriodId} />
        </label>
      </DataSlot>
      <details className="teacher-reports__jump" id={periodList.length ? undefined : 'report-sections'}>
        <summary>Jump to a report</summary>
        <nav className="teacher-reports__links" aria-label="Report sections" tabIndex={-1}>
          <a href={periodId ? '#report-grades' : undefined} aria-disabled={!periodId}>Grades</a>
          <a href={periodId ? '#report-pacing' : undefined} aria-disabled={!periodId}>Pacing</a>
          <a href="#report-curriculum" onClick={() => { historyRef.current.open = true; }}>Curriculum history</a>
          <a href="#report-tutor">Tutor insights (all time)</a>
          <a href="#report-records" onClick={() => { recordsRef.current.open = true; }}>Official records</a>
        </nav>
      </details>
      <div className="teacher-reports__anchor" id="report-grades" tabIndex={-1}>
        {periodId ? <ReportCardView learnerId={learnerId} periodId={periodId} periodLabel={periodLabel} closed={closed} />
          : <PeriodPanelSpace title="Report card" Shape={ReportCardShape} />}
      </div>
      <div className="teacher-reports__anchor" id="report-pacing" tabIndex={-1}>
        {periodId ? <PacingPanel learnerId={learnerId} periodId={periodId} periodLabel={periodLabel} />
          : <PeriodPanelSpace title="Progress & pacing" Shape={PacingShape} />}
      </div>
      {/* Every course, unit and lesson with recorded work — 100+ nodes for one
          child, so it folds (audit 2026-10-29: Reports ran to ~15,000px). */}
      <details className="teacher-panel teacher-fold teacher-records-history teacher-reports__anchor" id="report-curriculum" ref={historyRef}>
        <summary><h3 className="teacher-panel__title">Curriculum history</h3><span>{periodLabel ?? 'All periods'}</span></summary>
        <PanelFrame componentId="RecordsTab" regionId="Recorded-work" reserve placeholder={HistoryShape}
          title="Recorded work"
          hideTitle
          state={history.state}
          resource={history}
          emptyCopy="No recorded evidence yet."
        >
          {history.data?.curriculumHistory && <CurriculumHistoryOverview history={history.data.curriculumHistory} resolveTitle={resolveNodeTitle} />}
        </PanelFrame>
      </details>
      <div className="teacher-reports__anchor" id="report-tutor" tabIndex={-1}>
        <PanelFrame componentId="RecordsTab" regionId="Tutor-insights" reserve placeholder={InsightsShape}
          title="Tutor insights"
          state={insights.state}
          resource={insights}
          emptyCopy="No tutor insights yet."
        >
          <p className="teacher-reports__scope">Across all academic periods</p>
          {insights.data && <InstructionalInsightsOverview insights={insights.data} />}
        </PanelFrame>
      </div>
      {/* Where the child is weak comes first; the permanent record and
          freezing a period fold below it. The most destructive verb on the
          page stays out of the default view (UX audit E20). */}
      <details className="teacher-panel teacher-fold teacher-period-admin teacher-reports__anchor" id="report-records" ref={recordsRef}>
        <summary><h3 className="teacher-panel__title">Records and closing the period</h3><span>Transcript, closed periods, freeze this period</span></summary>
        <a
          className="teacher-pdf-pill"
          href={`/api/v1/school/transcript?learnerId=${encodeURIComponent(learnerId)}&format=pdf`}
          target="_blank"
          rel="noreferrer"
        >
          PDF · Transcript
        </a>
        <FrozenHistory learnerId={learnerId} periods={periodList} refreshKey={frozenRefresh} />
        {periodId && (
          <ClosePeriodPanel
            key={`${learnerId}:${periodId}`}
            learnerId={learnerId}
            periodId={periodId}
            periodLabel={periodLabel}
            onClosed={() => setFrozenRefresh((n) => n + 1)}
          />
        )}
      </details>
      <a className="teacher-reports__back" href="#report-sections">Back to report sections</a>
    </div>
  );
}
