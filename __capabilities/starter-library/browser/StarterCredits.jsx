function webUri(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value) && URL.canParse(value) ? value : null;
}

function CreditLink({ href, children }) {
  return href ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>;
}

export default function StarterCredits({ records, className, label = 'Credits' }) {
  if (!records?.length) return null;
  return <section className={className} aria-label={label}>
    {records.map(record => {
      const source = webUri(record.sourceUri) ?? webUri(record.source);
      return <div key={record.assetId} data-asset-id={record.assetId}>
        <div>
          <span>{record.attribution}</span>
          {record.source && <> · <CreditLink href={source}>{record.source}</CreditLink></>}
          {record.license && <> · <CreditLink href={webUri(record.licenseUrl)}>{record.license}</CreditLink></>}
        </div>
        {record.editionId && <div>Edition {record.editionId}</div>}
        {record.publicDomainBasis && <div>{record.publicDomainBasis}</div>}
        {record.attributionParties?.map((credit, index) => <div key={'party-' + index}>{credit}</div>)}
        {record.notices?.map((notice, index) => <div key={'notice-' + index}>{notice}</div>)}
        {record.previousChanges?.map((change, index) => <div key={'history-' + index}>{change}</div>)}
        {record.changes && <div>{record.changes}</div>}
      </div>;
    })}
  </section>;
}
