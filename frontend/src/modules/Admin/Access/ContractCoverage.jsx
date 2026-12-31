import React from 'react';

const actions = {
  registration: 'Check the owner registry.',
  implementation: 'Run the mounted operation tests.',
  identity: 'Check the operation ID and selector.',
  IAM: 'Compare permission decisions with enforcement.',
  documentation: 'Complete the guide and stability information.',
  publication: 'Record visibility and justify exclusions.',
  validation: 'Test the request and response examples.',
  sandbox: 'Verify execution or renew the exemption.',
  discoverability: 'Repair links to the operation.',
  compatibility: 'Review contract changes and migration steps.',
  editorial: 'Review terminology, examples and recovery instructions.',
};

export default function ContractCoverage({ report, id, owner }) {
  const entry = report?.byId?.[id];
  return <section>
    <h3>Contract coverage</h3>
    <p>Owner {entry?.owner ?? owner ?? 'unknown'}</p>
    {!entry && <p>Evidence unavailable for this revision. Install the matching coverage report.</p>}
    <table>
      <thead><tr><th>Check</th><th>Result</th><th>Next action</th></tr></thead>
      <tbody>{Object.entries(actions).map(([dimension, action]) => {
        const status = entry?.dimensions?.[dimension] ?? 'missing';
        return <tr key={dimension}>
          <th scope="row">{dimension}</th><td>{status}</td>
          <td>{['inapplicable', 'confirmed'].includes(status) ? '—' : action}</td>
        </tr>;
      })}</tbody>
    </table>
  </section>;
}
