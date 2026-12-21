import React, {useRef, useState} from 'react';

const digest = /^[0-9a-f]{64}$/;
const pin = import.meta.env.VITE_STUDIO_CUE_SHA256;
async function readLedger(file) {
  if (!file || !digest.test(pin) || file.size > 4_000_000) throw Error();
  const bytes = await file.arrayBuffer();
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  if (hash !== pin) throw Error();
  const data = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes));
  if (data.schema !== 1 || !digest.test(data.source) || !Array.isArray(data.rows) || !data.rows.length) throw Error();
  const seen = new Set();
  for (const row of data.rows) {
    if (!row.path || seen.has(row.path) || !digest.test(row.sha256) ||
        !['1','2','3'].includes(row.priority) || !/^\d+$/.test(row.bytes) ||
        (row.audition_hash && !digest.test(row.audition_hash))) throw Error();
    seen.add(row.path);
  }
  return data.rows.sort((a,b)=>Number(a.priority)-Number(b.priority)||a.path.localeCompare(b.path));
}

export default function StudioCueReview() {
  const [rows, setRows] = useState([]);
  const [query, search] = useState('');
  const [filter, choose] = useState('priority');
  const [error, fail] = useState(false);
  const [limit, show] = useState(30);
  const revision = useRef(0);
  async function load(event) {
    const id = ++revision.current;
    const file = event.target.files[0];
    event.target.value = '';
    setRows([]); fail(false); show(30); search(''); choose('priority');
    try {
      const next = await readLedger(file);
      if (id === revision.current) setRows(next);
    } catch {
      if (id === revision.current) fail(true);
    }
  }
  const filters = {
    priority: ['Priority 1', r=>r.priority==='1'],
    empty: ['Empty slots', r=>Number(r.bytes)===0],
    binding: ['Verify trigger', r=>r.trigger==='Verify binding'],
    candidate: ['Candidate ready for audition', r=>!!r.audition_hash],
    missing: ['No candidate', r=>!r.audition_hash],
    all: ['All cues', ()=>true]
  };
  const visible = rows.filter(r=>filters[filter][1](r) && [r.path,r.trigger].join(' ').toLowerCase().includes(query.toLowerCase().trim()));
  return <section style={{maxWidth:960, margin:'auto', padding:'1rem', overflowWrap:'anywhere'}}>
    <h1>Director · Sound review</h1>
    <p role="status"><strong>Hold recording and distribution.</strong> Originals remain audible in private rehearsal. Candidate sounds require audition and rights review.</p>
    <p>Open the private sound inventory for this build. The file stays in this tab.</p>
    <label>Sound inventory <input type="file" accept=".json" onChange={load}/></label>
    {error && <p role="alert">Inventory unavailable or changed. Check the build and file version.</p>}
    {!!rows.length && <>
      <h2>{rows.length} unresolved entries</h2>
      <label>Review group <select value={filter} onChange={e=>{choose(e.target.value);show(30)}}>
        {Object.entries(filters).map(([key,[name,match]])=><option key={key} value={key}>{name} ({rows.filter(match).length})</option>)}
      </select></label>{' '}
      <label>Find cue <input type="search" value={query} onChange={e=>{search(e.target.value);show(30)}}/></label>
      <p aria-live="polite">{visible.length} matches</p>
      {visible.slice(0,limit).map(r=><article key={r.path} style={{borderTop:'1px solid currentColor',padding:'1rem 0'}}>
        <strong>{r.path}</strong>
        <p>{r.trigger} · {r.rehearsal} · {r.audition_hash?'Audition pending':'No candidate'}</p>
        <details><summary>File details</summary>
          <p>Original SHA-256 <code>{r.sha256}</code></p>
          {r.audition_hash && <p>{r.alternative} · SHA-256 <code>{r.audition_hash}</code></p>}
        </details>
      </article>)}
      {visible.length>limit && <button type="button" onClick={()=>show(limit+30)}>Show more</button>}
    </>}
  </section>;
}
