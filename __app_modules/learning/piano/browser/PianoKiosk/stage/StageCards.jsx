import ProfileAvatar from '../../../../../../frontend/src/lib/identity/ProfileAvatar.jsx';
import { stageNameOf } from './stageState.js';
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

export function RestCard({ title }) {
  return (
    <section className="piano-stage__card" data-testid="stage-rest">
      <VillageScene village />
      {title && <h1 className="piano-stage__title">{title}</h1>}
    </section>
  );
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
