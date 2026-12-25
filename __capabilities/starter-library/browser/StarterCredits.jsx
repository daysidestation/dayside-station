function webUri(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value) && URL.canParse(value) ? value : null;
}

function CreditLink({ href, children }) {
  return href ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>;
}

/** A person can read and type this address, also on a screen without a browser. */
const readableAddress = uri => uri.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');

/**
 * One entry per work, author, source and licence, with every further line once.
 * Edition ids and digests stay in the installed record; they are of no use on a screen.
 */
export function groupCredits(records) {
  const groups = new Map();
  for (const record of records) {
    const link = webUri(record.sourceUri) ?? webUri(record.source);
    // A named source keeps its name. A bare file address gives way to the page about the work.
    const source = link && webUri(record.source) ? readableAddress(link) : record.source ?? null;
    const key = JSON.stringify([record.attribution, source, link, record.license, record.licenseUrl]);
    if (!groups.has(key)) {
      groups.set(key, { attribution: record.attribution, source, link, license: record.license,
        licenseUrl: webUri(record.licenseUrl), assetIds: [], lines: new Set() });
    }
    const group = groups.get(key);
    group.assetIds.push(record.assetId);
    for (const line of [record.publicDomainBasis, ...(record.attributionParties ?? []), ...(record.notices ?? []),
      ...(record.previousChanges ?? []), record.changes]) if (line) group.lines.add(line);
  }
  return [...groups.values()].map(group => ({ ...group, lines: [...group.lines] }));
}

export default function StarterCredits({ records, className, label = 'Credits' }) {
  if (!records?.length) return null;
  return <section className={className} aria-label={label}>
    {groupCredits(records).map(({ attribution, source, link, license, licenseUrl, assetIds, lines }) =>
      <div key={assetIds[0]} data-asset-ids={assetIds.join(' ')}>
        <div>
          <span>{attribution}</span>
          {source && <> · <CreditLink href={link}>{source}</CreditLink></>}
          {license && <> · <CreditLink href={licenseUrl}>{license}</CreditLink></>}
        </div>
        {lines.map(line => <div key={line}>{line}</div>)}
      </div>)}
  </section>;
}
