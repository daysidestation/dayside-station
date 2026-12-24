import { useState } from 'react';
import { DaysideMediaPath } from '../../../../../../frontend/src/lib/api.mjs';
import ProfileAvatar from '../../../../../../frontend/src/lib/identity/ProfileAvatar.jsx';
import { stageNameOf } from './stageState.js';
import { StageMounted } from './StageContext.js';
import { Burst, VillageScene, Wreath } from './StageScene.jsx';

/** Names set large, one size down for each step in length, so a long one still fits its line. */
const sizeOf = (name) => (name.length <= 8 ? 'xl' : name.length <= 14 ? 'l' : 'm');

function Performer({ profile }) {
  return (
    <div className="piano-stage__portrait">
      <Wreath />
      <ProfileAvatar id={profile?.id} name={stageNameOf(profile)} size={640} />
    </div>
  );
}

/** The tablet's own card: a village, and the show's title. */
function VillageCard({ title }) {
  return (
    <section className="piano-stage__card" data-testid="stage-rest">
      <VillageScene village />
      {title && <h1 className="piano-stage__title">{title}</h1>}
    </section>
  );
}

/** A picture of the show, edge to edge. It counts as shown once it is drawn; one that will not load leaves the village. */
export function PictureCard({ image, title, token }) {
  const [state, setState] = useState('loading');
  return (
    <>
      {state === 'failed' ? <VillageCard title={title} /> : (
        <section className="piano-stage__card" data-testid="stage-picture">
          <img className="piano-stage__picture" src={DaysideMediaPath(image)} alt="" draggable="false"
            onLoad={() => setState('shown')} onError={() => setState('failed')} />
        </section>
      )}
      {state !== 'loading' && <StageMounted token={token} />}
    </>
  );
}

export function RestCard({ title, image, token }) {
  if (image) return <PictureCard key={image} image={image} title={title} token={token} />;
  return <><VillageCard title={title} /><StageMounted token={token} /></>;
}

export function UpNextCard({ profile, piece }) {
  const name = stageNameOf(profile);
  return (
    <section className="piano-stage__card piano-stage__card--next" data-testid="stage-up-next">
      <VillageScene />
      <Performer profile={profile} />
      <div className="piano-stage__words">
        <p className="piano-stage__next">Up next</p>
        <h1 className="piano-stage__name" data-size={sizeOf(name)}>{name}</h1>
        {piece && <p className="piano-stage__piece" data-long={piece.length > 26 || undefined}>{piece}</p>}
      </div>
    </section>
  );
}

export function ApplauseCard({ profile }) {
  const name = stageNameOf(profile);
  return (
    <section className="piano-stage__card piano-stage__card--applause" data-testid="stage-applause">
      <VillageScene deepSnow />
      <div className="piano-stage__bow">
        <Burst />
        <Performer profile={profile} />
      </div>
      <h1 className="piano-stage__bravo" data-size={sizeOf(name)}>Bravo, {name}!</h1>
    </section>
  );
}
