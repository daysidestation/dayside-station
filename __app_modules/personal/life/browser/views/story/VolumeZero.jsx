import { Button, FieldRow, Select } from '@/lib/ui';
import { IconArrowLeft, IconDownload, IconPlus } from '@tabler/icons-react';
import { referenceKey, referenceTypes, mentionsOf } from './archive.mjs';
import './VolumeZero.scss';

export const emptyVolumeZero = { type: '', query: '', key: '', editor: null };

const prompts = {
  People: 'How do you know this person? What do you want to remember about them?',
  Threads: 'What connects the different chapters of this arc?',
  Places: 'What has this place meant to you?',
  Themes: 'Where does this theme keep showing up?',
  Projects: 'What were you trying to make, and how did it evolve?',
  Career: 'How has this work shaped you?',
  Trips: 'What ties these journeys together?',
};
const category = type => type === 'Threads' ? 'Main arcs' : type;
export const matchesKey = (item, key) => item.key === key || item.aliases?.includes(key);
const profilesFor = subject => subject.stories.filter(story => story.reference && matchesKey(subject, story.reference.key));

function ProfileEditor({ editor, atlas, change, save, busy }) {
  const { type, name, body } = editor;
  const key = editor.key || referenceKey(type, name);
  const existing = atlas.find(item => matchesKey(item, key));
  const duplicate = !editor.key && existing && profilesFor(existing).length > 0;
  const update = patch => change({ editor: { ...editor, ...patch } });
  function submit(event) {
    event.preventDefault();
    if (!key || duplicate || !body.trim() || !name.trim() || busy) return;
    save({ title: name.trim(), body, reference: { type, name: name.trim(), key: existing?.key || key } });
  }
  return <form className="life-story__writer" onSubmit={submit}>
    <h3>{editor.key ? name : 'New profile'}</h3>
    {!editor.key && <FieldRow>
      <label>Section<Select density="compact" value={type} onChange={event => update({ type: event.target.value })}>
        {referenceTypes.map(value => <option key={value} value={value}>{category(value)}</option>)}
      </Select></label>
      <label>Name<input className="ds-input" autoComplete="off" required maxLength={160} value={name}
        onChange={event => update({ name: event.target.value })} /></label>
    </FieldRow>}
    {duplicate && <p role="status">This profile is already open. Choose another name or cancel to return to the list.</p>}
    <label>{prompts[type]}<textarea className="ds-input" rows={5} required value={body} onChange={event => update({ body: event.target.value })} /></label>
    <div className="life-story__actions">
      <Button density="compact" wrapLabel={false} type="submit" disabled={busy || duplicate || !key || !body.trim() || !name.trim()}>
        <IconDownload size={18} aria-hidden />Download profile
      </Button>
      <Button variant="plain" density="compact" onClick={() => change({ editor: null })}>Cancel</Button>
    </div>
    <p className="life-muted">Keep the Markdown file with your archive. Open it with your chapters to see their connections.</p>
  </form>;
}

function Directory({ atlas, state, change }) {
  const { type, query } = state;
  const term = query.trim().toLowerCase();
  const matches = atlas.filter(item => (!type || type === item.type) && item.name.toLowerCase().includes(term));
  return <>
    <div className="life-story__actions">
      <h3>Volume Zero</h3>
      <Button variant="plain" density="compact" wrapLabel={false} onClick={() => change({ editor: { type: type || 'People', name: '', body: '' } })}>
        <IconPlus size={17} aria-hidden />New profile
      </Button>
    </div>
    {!atlas.length ? <>
      <p>Keep the people, places and main arcs of your story together across chapters.</p>
      <p className="life-muted">Open a Volume Zero folder or any chapter index to start. You can also create a profile here.</p>
      <div className="life-zero__sections">
        {referenceTypes.map(value => <Button variant="plain" density="compact" wrapLabel={false} className="life-story__row" key={value}
          onClick={() => change({ editor: { type: value, name: '', body: '' } })}>
          {category(value)}<IconPlus size={16} aria-hidden />
        </Button>)}
      </div>
    </> : <>
      <FieldRow className="life-story__filters">
        <input className="ds-input" type="search" aria-label="Search Volume Zero" placeholder="Find a subject" value={query}
          onChange={event => change({ query: event.target.value })} />
        <Select density="compact" aria-label="Volume Zero section" value={type} onChange={event => change({ type: event.target.value })}>
          <option value="">All sections</option>
          {referenceTypes.map(value => <option key={value} value={value}>{category(value)}</option>)}
        </Select>
      </FieldRow>
      {!matches.length && <p role="status">No matches. <Button variant="plain" density="compact"
        onClick={() => change({ query: '', type: '' })}>Show all</Button></p>}
      {referenceTypes.map(value => {
        const group = matches.filter(item => item.type === value);
        if (!group.length) return null;
        return <section className="life-zero__group" key={value}>
          <h4>{category(value)} <small className="life-muted">{group.length}</small></h4>
          <div className="life-story__list">
            {(type ? group : group.slice(0, 8)).map(item => {
              const profiles = profilesFor(item);
              const chapters = item.stories.filter(story => !story.reference).length;
              return <Button variant="plain" density="compact" wrapLabel={false} key={item.key} className="life-story__row" onClick={() => change({ key: item.key })}>
                {item.name}
                <span className="life-muted">{[profiles.length ? 'Profile' : '', chapters ? chapters + (chapters === 1 ? ' chapter' : ' chapters') : '']
                  .filter(Boolean).join(' · ') || 'Mention'}</span>
              </Button>;
            })}
          </div>
          {!type && group.length > 8 && <Button variant="plain" density="compact"
            onClick={() => change({ type: value })}>Show all {group.length} {category(value).toLowerCase()}</Button>}
        </section>;
      })}
    </>}
  </>;
}

function Profile({ subject, change, openStory, linked, link }) {
  const profiles = profilesFor(subject);
  const material = subject.stories.filter(story => !profiles.includes(story));
  const { key, name, type } = subject;
  return <>
    <Button variant="plain" density="compact" wrapLabel={false} onClick={() => change({ key: '' })}>
      <IconArrowLeft size={18} aria-hidden />All profiles
    </Button>
    <article className="life-story__reader">
      <div className="life-muted">{category(type)}</div>
      <h3>{name}</h3>
      {profiles.map(item => <section key={item.path} className="life-zero__profile">
        {item.subtitle && <p>{item.subtitle}</p>}
        {item.markdown && <p>{item.markdown}</p>}
        <Button variant="plain" density="compact" onClick={() => openStory(item.path)}>
          {item.dates ? 'Open profile · ' + item.dates : 'Open profile'}
        </Button>
      </section>)}
      <div className="life-story__actions">
        {linked ? <span role="status" className="life-muted">Linked to current chapter</span>
          : <Button variant="plain" density="compact" onClick={() => link({ key, name, type })}>Link to current chapter</Button>}
        {!profiles.length && <Button variant="plain" density="compact" onClick={() => change({ editor: { key, type, name, body: '' } })}>
          Create profile
        </Button>}
      </div>
      {!!material.length && <section className="life-zero__group">
        <h4>Across the archive</h4>
        {material.map(story => {
          const mentions = mentionsOf(story, subject);
          const primary = story.sections.find(group => group.name === type)?.entries.find(entry => mentions.includes(entry));
          const first = primary || mentions[0];
          const other = mentions.filter(mention => mention !== first);
          const passage = mention => [mention.title !== name && mention.title, mention.text].filter(Boolean).join(' · ');
          return <div className="life-zero__appearance" key={story.path}>
            <Button variant="plain" density="compact" onClick={() => openStory(story.path, primary ? type : '')}>{story.title}</Button>
            {story.dates && <span className="life-muted">{story.dates}</span>}
            {first && passage(first) && <p>{passage(first)}</p>}
            {!!other.length && <details>
              <summary>{other.length === 1 ? '1 more passage' : other.length + ' more passages'}</summary>
              {other.map((mention, index) => <p key={index}>{passage(mention)}</p>)}
            </details>}
          </div>;
        })}
      </section>}
    </article>
  </>;
}

export function VolumeZero({ atlas, state, setState, busy, save, openStory, related, link }) {
  const subject = atlas.find(item => matchesKey(item, state.key));
  const change = patch => setState(previous => ({ ...previous, ...patch }));
  return <section className="life-zero" aria-label="Volume Zero">
    {state.editor ? <ProfileEditor editor={state.editor} atlas={atlas} change={change} save={save} busy={busy} />
      : subject ? <Profile subject={subject} change={change} openStory={openStory}
          linked={related.some(item => matchesKey(subject, item.key))} link={link}/>
      : <Directory atlas={atlas} state={state} change={change} />}
  </section>;
}
