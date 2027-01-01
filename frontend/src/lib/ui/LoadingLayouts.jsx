import { Skeleton, SkeletonText } from './Skeleton.jsx';

// Use the same list, card and row classes as the owner. Supply columns as
// fractions of the available width, including the space for action controls.
export function ListShape({ count, className, itemClass, icon, detail = false, trailing = false }) {
  return <ul aria-hidden="true" className={className} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
    {Array.from({ length: count }, (_, i) => <li key={i} className={itemClass}>
      <div style={{ display: 'flex', alignItems: 'center', width: '100%', gap: '0.75em', paddingBlock: '0.6em' }}>
        {icon && <Skeleton circle={icon === 'avatar'} width={icon === 'cover' ? '3em' : '2em'} height={icon === 'cover' ? '4em' : '2em'} />}
        <div style={{ flex: 1, minWidth: 0 }}>
          <SkeletonText width="64%" />
          {detail && <small><SkeletonText width="85%" /></small>}
        </div>
        {trailing && <SkeletonText width="16%" />}
      </div>
    </li>)}
  </ul>;
}

export function GridShape({ count, className, itemClass, ratio, min = '14em', detail = true }) {
  return <div aria-hidden="true" className={className} style={className ? undefined : {
    display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, ' + min + '), 1fr))', gap: '1em',
  }}>
    {Array.from({ length: count }, (_, i) => <div key={i} className={itemClass}>
      {ratio && <Skeleton style={{ aspectRatio: ratio }} />}
      <strong><SkeletonText width="65%" /></strong>
      {detail && <SkeletonText width="85%" />}
    </div>)}
  </div>;
}

export function TableShape({ count, columns, className }) {
  const cells = (Cell) => columns.map((width, i) => (
    <Cell key={i} style={{ width, padding: '0.625em 0.4em' }}><SkeletonText width="80%" /></Cell>
  ));
  return <table className={className} aria-hidden="true" style={{ width: '100%', tableLayout: 'fixed' }}>
    <thead><tr>{cells('th')}</tr></thead>
    <tbody>{Array.from({ length: count }, (_, i) => <tr key={i}>{cells('td')}</tr>)}</tbody>
  </table>;
}

export function FormShape({ count, className, inline = false }) {
  return <div className={className} aria-hidden="true">
    {Array.from({ length: count }, (_, i) => <div key={i} style={{
      display: 'flex', gap: '0.4em', marginBlockEnd: '1em',
      flexDirection: inline ? 'row' : 'column', alignItems: inline ? 'center' : 'stretch',
    }}>
      <SkeletonText width={inline ? '45%' : '30%'} />
      <Skeleton width={inline ? '45%' : '100%'} height="2.35em" />
    </div>)}
  </div>;
}

export function ArticleShape({ count, className, cover = false }) {
  return <article className={className} aria-hidden="true">
    <h2><SkeletonText width="72%" /></h2>
    {cover && <Skeleton style={{ aspectRatio: '16 / 9' }} />}
    <p>{Array.from({ length: count }, (_, i) => <SkeletonText key={i} width={i === count - 1 ? '55%' : '100%'} />)}</p>
  </article>;
}

export function PlotShape({ className, ratio }) {
  return <div className={className} aria-hidden="true">
    <Skeleton style={{ aspectRatio: ratio }} />
    <SkeletonText center width="45%" />
  </div>;
}

export function VideoShape() {
  return <div aria-hidden="true" style={{ width: '100%', aspectRatio: '16 / 9' }}>
    <Skeleton height="100%" radius="0" />
  </div>;
}
