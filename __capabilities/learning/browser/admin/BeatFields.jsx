import React, { useState } from 'react';

function Catalog({ client, choose, image }) {
  const [term, setTerm] = useState('');
  const [results, setResults] = useState();
  const [error, setError] = useState('');
  async function search() {
    setError('');
    setResults();
    try {
      setResults(await client.search(term, image));
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <>
      <div className="le-row">
        <label>
          Catalog search
          <input value={term} onChange={(e) => setTerm(e.target.value)} />
        </label>
        <button disabled={!term.trim()} onClick={search}>
          Search
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {results?.length === 0 && <p>No matches</p>}
      {results?.map((item) => (
        <button
          key={item.id}
          onClick={() => {
            choose(item);
            setResults();
          }}
        >
          {item.title}
          <small>{item.id}</small>
        </button>
      ))}
    </>
  );
}
const labels = { src: 'Media path', alt: 'Image description', options: 'Choices · one per line' };
export function BeatFields({ beat, registry, patch, client, upload }) {
  const descriptor = Object.hasOwn(registry, beat.use) ? registry[beat.use] : undefined;
  const inputs = beat.with && typeof beat.with === 'object' && !Array.isArray(beat.with) ? beat.with : {};
  const options = Array.isArray(inputs.options)
    ? inputs.options.map((option) => (typeof option === 'string' ? option : ''))
    : [];
  const field = (key, value) =>
    patch({
      with: { ...inputs, [key]: value },
      ...(key === 'options' ? { answerKey: undefined } : {}),
    });
  return (
    <>
      <label>
        Module
        <select
          aria-label="Module"
          value={descriptor ? beat.use : ''}
          onChange={(e) => {
            const use = e.target.value;
            patch({
              use,
              with: {},
              answerKey: undefined,
              response: registry[use].input ? 'each' : 'none',
              graded: false,
            });
          }}
        >
          {!descriptor && (
            <option disabled value="">
              Choose a module
            </option>
          )}
          {Object.keys(registry).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </label>
      {descriptor?.fields?.map((key) => (
        <React.Fragment key={key}>
          <label>
            {labels[key] ?? key[0].toUpperCase() + key.slice(1)}
            <textarea
              readOnly={client.student && key === 'src'}
              rows={key === 'src' ? 2 : 4}
              value={
                key === 'options' ? options.join('\n') : typeof inputs[key] === 'string' ? inputs[key] : ''
              }
              onChange={(e) => {
                const text = e.target.value;
                field(key, key === 'options' ? (text ? text.split('\n') : []) : text || undefined);
              }}
            />
          </label>
          {key === 'options' && (
            <small>
              {options.some((option) => !option.trim()) && 'Remove blank choices. '}Editing choices clears the
              private answer.
            </small>
          )}
          {key === 'src' && (
            <>
              {!client.student && (
                <Catalog
                  client={client}
                  image={beat.use === 'image@1'}
                  choose={(item) => field(key, item.src)}
                />
              )}
              {beat.use === 'image@1' && (
                <label>
                  Upload image
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      const file = e.target.files[0];
                      if (file) upload(file);
                      e.target.value = '';
                    }}
                  />
                </label>
              )}
            </>
          )}
        </React.Fragment>
      ))}
      <div className="le-row">
        <label>
          Response
          <select value={beat.response ?? 'none'} onChange={(e) => patch({ response: e.target.value })}>
            <option value="none">None</option>
            <option value="one">One</option>
            <option value="each">Each person</option>
          </select>
        </label>
        {!client.student && (
          <>
            <label>
              Attribution
              <select
                value={String(beat.attributed ?? '')}
                onChange={(e) =>
                  patch({ attributed: e.target.value === '' ? undefined : e.target.value === 'true' })
                }
              >
                <option value="">Room default</option>
                <option value="true">Named</option>
                <option value="false">Anonymous</option>
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={beat.graded ?? false}
                onChange={(e) => patch({ graded: e.target.checked })}
              />{' '}
              Graded
            </label>
          </>
        )}
      </div>
      {descriptor?.validKey && (
        <label>
          Private answer
          <select
            value={beat.answerKey ?? ''}
            onChange={(e) => patch({ answerKey: e.target.value === '' ? undefined : Number(e.target.value) })}
          >
            <option value="">No key</option>
            {options.map((item, i) => (
              <option key={i} value={i}>
                {i + 1}. {item}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}

export function References({ beat, patch, client, newId }) {
  const refs = beat.references ?? [];
  if (!Array.isArray(refs) || refs.some((ref) => !ref || typeof ref !== 'object' || Array.isArray(ref))) {
    return (
      <div role="alert">
        Invalid references.{' '}
        <button
          onClick={() =>
            patch({
              references: Array.isArray(refs)
                ? refs.filter((ref) => ref && typeof ref === 'object' && !Array.isArray(ref))
                : [],
            })
          }
        >
          Remove invalid references
        </button>
      </div>
    );
  }
  return (
    <>
      {refs.map((ref, index) => {
        function change(values) {
          patch({
            references: refs.map((item) =>
              item === ref
                ? {
                    ...item,
                    approval: undefined,
                    ...(('query' in values || 'code' in values) && { requestedSource: undefined }),
                    ...values,
                  }
                : item,
            ),
          });
        }
        return (
          <fieldset key={ref.id}>
            <legend>Reference {index + 1}</legend>
            <label>
              Source
              <select value={ref.code} onChange={(e) => change({ code: e.target.value, query: '' })}>
                <option value="SC">Scripture</option>
                <option value="WP">Wikipedia</option>
                <option value="PX">Plex</option>
              </select>
            </label>
            <label>
              {ref.code === 'PX' ? 'Plex rating key' : 'Look up'}
              <input value={ref.query} onChange={(e) => change({ query: e.target.value })} />
            </label>
            {ref.code === 'PX' && (
              <Catalog client={client} choose={(item) => change({ query: item.id.replace(/^plex:/, '') })} />
            )}
            <label>
              <input
                type="checkbox"
                checked={!!ref.optional}
                onChange={(e) => change({ optional: e.target.checked })}
              />{' '}
              Optional
            </label>
            <button onClick={() => patch({ references: refs.filter((item) => item !== ref) })}>
              Remove reference
            </button>
          </fieldset>
        );
      })}
      <button onClick={() => patch({ references: [...refs, { id: newId(), code: 'SC', query: '' }] })}>
        Add reference
      </button>
    </>
  );
}
