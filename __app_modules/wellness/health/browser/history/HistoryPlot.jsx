import { useEffect, useRef, useState } from 'react';

const colors = { green: 'success', blue: 'info', yellow: 'warning', red: 'danger', neutral: 'text-mid' };
const bands = { custom: 'Range', year: 'Years', half: 'Halves', month: 'Months', week: 'Weeks', day: 'Days' };

export function HistoryPlot({ weightUnit, periods, selected, onInspect, onActivate, onEscape }) {
  const plot = useRef(null);
  const gesture = useRef(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width || 640));
    observer.observe(plot.current);
    return () => observer.disconnect();
  }, []);

  const size = periods.length;
  const step = width / size;
  const x = i => step * (i + 0.5);
  const bar = Math.min(26, step * 0.76);
  const at = event => {
    const box = plot.current.getBoundingClientRect();
    return Math.min(size - 1, Math.max(0, Math.floor((event.clientX - box.left) * size / box.width)));
  };
  const masses = periods.flatMap(p => [p.lastMass, p.trend]).filter(Number.isFinite);
  const low = Math.min(...masses);
  const high = Math.max(...masses);
  const y = value => 37 - (value - (high + low) / 2) * 60 / Math.max(0.5, high - low);
  const balance = 44 / Math.max(1, ...periods.map(p => Math.abs(p.mean)));
  const exercise = 42 / Math.max(1, ...periods.map(p => p.exerciseMean));
  const groups = [];
  periods.forEach(({ unit }, i) => {
    if (groups.at(-1)?.unit !== unit) groups.push({ unit, start: i });
  });
  const groupSize = i => (groups[i + 1]?.start ?? size) - groups[i].start;
  const compact = groups.some((_, i) => groupSize(i) * step < 58);
  const current = periods[selected];
  const keyDown = event => {
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowDown': onInspect(selected - 1); break;
      case 'ArrowRight':
      case 'ArrowUp': onInspect(selected + 1); break;
      case 'Home': onInspect(0); break;
      case 'End': onInspect(size - 1); break;
      case 'Enter': if (!event.repeat) onActivate(selected); break;
      case 'Escape': onEscape(); break;
      default: return;
    }
    event.preventDefault();
  };

  return <>
    {!weightUnit && compact && <div className="history-legend">
      {[...new Set(groups.map(group => bands[group.unit]))].map(name => name[0] + ' ' + name).join(' · ')}
    </div>}
    <div className="history-bands">
      {groups.map(({ unit, start }, i) => <span key={start}
        title={bands[unit]} style={{ flexGrow: groupSize(i) }}>
        {weightUnit && groupSize(i) * step < 48 ? null : !compact || weightUnit ? bands[unit] : groupSize(i) * step >= 11 ? bands[unit][0] : null}
      </span>)}
    </div>
    <div className={weightUnit ? "history-tracks weight-tracks" : "history-tracks"}>
      {!weightUnit && <div className="history-labels">
        <span>Weight</span><span>Balance<br />0 kcal</span><span>Exercise</span><span>Usable</span>
      </div>}
      <div ref={plot} role="slider" aria-label="History period" tabIndex={0}
        aria-valuemin={1} aria-valuemax={size} aria-valuenow={selected + 1}
        aria-valuetext={current.from + ' to ' + current.to}
        onKeyDown={keyDown} onMouseMove={e => onInspect(at(e), true)}
        onMouseLeave={() => onInspect(null, true)}
        onPointerDown={e => { gesture.current = { start: e.clientX, moved: false }; }}
        onPointerMove={e => {
          const drag = gesture.current;
          if (!drag || !['touch', 'pen'].includes(e.pointerType)) return;
          if (Math.abs(e.clientX - drag.start) > 5) drag.moved = true;
          if (drag.moved) onInspect(at(e));
        }}
        onPointerCancel={() => { gesture.current = null; }}
        onClick={e => {
          if (!gesture.current?.moved) onActivate(e.detail ? at(e) : selected);
          gesture.current = null;
        }}>
        {weightUnit ? <WeightPlot {...{ periods, selected, step, x, width, weightUnit }} /> : <svg viewBox={`0 0 ${width} 270`} preserveAspectRatio="none" aria-hidden="true">
          {groups.map(({ start }, i) => <rect key={start} x={start * step}
            width={groupSize(i) * step} height="270"
            fill="currentColor" opacity={i % 2 ? .08 : .03} />)}
          <rect x={selected * step} width={step} height="270" fill="var(--ds-accent)" opacity=".17" />
          <path d={`M0 130H${width} M0 232H${width}`} stroke="var(--ds-text-mid)" />
          {periods.map((p, i) => {
            const prev = periods[i - 1];
            const h = Math.max(2, Math.abs(p.mean) * balance);
            const credited = Math.max(2, p.exerciseMean * exercise);
            const tone = Object.keys(colors).find(key => p.tones[key]);
            const color = p.span === 1 ? `var(--ds-${colors[tone]})` : 'var(--ds-text-mid)';
            return <g key={p.from}>
              {p.trend != null && <line x1={prev?.trend == null ? x(i) - 1 : x(i - 1)}
                y1={y(prev?.trend ?? p.trend)} x2={x(i)} y2={y(p.trend)}
                stroke="var(--ds-accent)" strokeWidth="2" />}
              {p.lastMass != null && <circle cx={x(i)} cy={y(p.lastMass)} r="2.5" fill="currentColor" />}
              {p.mean != null && <rect x={x(i) - bar / 2} width={bar} height={h}
                y={p.mean > 0 ? 130 - h : p.mean === 0 ? 129 : 130} fill={color} />}
              {p.exerciseMean === 0 && <line x1={x(i) - bar / 2} x2={x(i) + bar / 2}
                y1="232" y2="232" stroke="currentColor" strokeWidth="2" />}
              {p.exerciseMean > 0 && <rect x={x(i) - bar / 2} width={bar} height={credited}
                y={232 - credited} fill="var(--ds-info)" />}
              <rect x={x(i) - bar / 2} width={bar} height="12" y="248"
                fill={p.count || (p.span === 1 && p.tones.blue) ? color : 'var(--ds-border)'}
                opacity={p.count ? .3 + .7 * p.count / p.span : 1} />
            </g>;
          })}
          <path d={`M${x(selected)} 0V270`} stroke="currentColor" strokeDasharray="3 3" />
        </svg>}
      </div>
    </div>
    <div className="history-ticks"><time>{periods[0].from}</time><time>{periods.at(-1).to}</time></div>
    {weightUnit ? <small className="weight-key">● Mean weight　↕ Range ({weightUnit})</small> : <small>● Last weigh-in · Line shows adjusted trend · Balance above zero is surplus · Dash on exercise baseline means zero</small>}
  </>;
}

function WeightPlot({ periods, selected, step, x, width, weightUnit }) {
  const values = periods.flatMap(p => [p.low, p.high]).filter(Number.isFinite);
  if (!values.length) return <p className="weight-empty">No weigh-ins in this range</p>;
  const height = width < 500 ? 152 : 200;
  const min = Math.floor(Math.min(...values)) - 1;
  const max = Math.ceil(Math.max(...values)) + 1;
  const interval = Math.ceil((max - min) / 4);
  const y = v => height - 18 - (v - min) * (height - 34) / (4 * interval);
  return <svg viewBox={`0 0 ${width} ${height}`} style={{ height }} aria-hidden="true">
    {[0, 1, 2, 3, 4].map(i => {
      const value = min + i * interval;
      return <g key={i}>
        <line x1="0" x2={width} y1={y(value)} y2={y(value)} stroke="var(--health-grid)" />
        <text x="-8" y={y(value) + 4} textAnchor="end" fill="var(--health-label)">{value} {weightUnit}</text>
      </g>;
    })}
    {periods.map((p, i) => p.measured && periods[i - 1]?.measured ? (
      <path key={p.from} d={`M${x(i - 1)} ${height - 18}V${y(periods[i - 1].average)}L${x(i)} ${y(p.average)}V${height - 18}Z`}
        fill="var(--ds-accent)" opacity=".16" />
    ) : null)}
    <rect x={selected * step} width={step} height={height} fill="var(--ds-accent)" opacity=".12" />
    {periods.map((p, i) => {
      const prev = periods[i - 1];
      return <g key={p.from}>
        {p.unit !== prev?.unit && <path d={`M${step * i} 0V${height}`} stroke="var(--health-grid)" />}
        {p.measured > 1 && <line x1={x(i)} x2={x(i)} y1={y(p.low)} y2={y(p.high)} stroke="var(--health-label)" />}
        {p.measured > 0 && prev?.measured > 0 && <line x1={x(i - 1)} x2={x(i)} y1={y(prev.average)}
          y2={y(p.average)} stroke="var(--ds-accent)" strokeWidth="1.6" />}
        {p.measured > 0 && <circle cx={x(i)} cy={y(p.average)} r={i === selected ? 4 : Math.min(3, step * .4)}
          fill={i === selected ? 'var(--health-figure)' : 'var(--ds-accent)'} />}
      </g>;
    })}
    <path d={`M${x(selected)} 0V${height}`} stroke="var(--health-label)" strokeDasharray="3 3" />
  </svg>;
}
