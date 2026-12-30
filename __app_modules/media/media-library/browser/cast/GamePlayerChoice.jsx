// "Whose game?": one line per saved game, a new game for somebody, or just playing. It says whose, when, where and
// what is kept before anything is sent (cast/gamePlayers.js has the rules).
import React, { useState } from 'react';
import { IconChevronDown, IconChevronRight, IconDeviceGamepad2 } from '@tabler/icons-react';
import ProfileAvatar from '@/lib/identity/ProfileAvatar.jsx';
import { PlainButton } from '../shared/PlainButton.jsx';
import { choiceOf, knownOf, openWords, whenWhere } from './gamePlayers.js';
import './Cast.scss';

function Line({ testId, picture, name, meta = [], onPress, first = false }) {
  return (
    <div className="cast-row">
      <PlainButton className="cast-row__button" data-testid={testId} data-autofocus={first || undefined} onClick={onPress}>
        {picture}
        <span className="cast-row__text">
          <span className="cast-row__name">{name}</span>
          {meta.map((line) => <span key={line} className="cast-row__meta cast-row__meta--said">{line}</span>)}
        </span>
      </PlainButton>
    </div>
  );
}

const portrait = (person) => <ProfileAvatar id={person.id} name="" size={80} />;

/**
 * @param {{ saved: object[], fresh: object[], justPlay: boolean }} question  from playersQuestion
 * @param {(chosen: { choice: object, words: string }) => void} onChoose
 */
export function GamePlayerChoice({ question: { saved, fresh, justPlay }, onChoose }) {
  const [opened, setOpened] = useState(false);
  const listId = React.useId();
  const several = saved.length > 0 && fresh.length > 1;
  const open = !several || opened;
  const Chevron = open ? IconChevronDown : IconChevronRight;
  return (
    <div className="cast-picker__list" role="group" aria-label="Whose game">
      {saved.map((person, index) => (
        <Line key={person.id} testId={`game-saved-${person.id}`} first={index === 0} picture={portrait(person)}
          name={`${person.name}’s game`} meta={[openWords(person), whenWhere(person), knownOf(person)].filter(Boolean)}
          onPress={() => onChoose({ choice: choiceOf(person), words: `${person.name}’s game` })} />
      ))}
      {several && (
        <PlainButton className="cast-picker__speakers-toggle" aria-expanded={open} aria-controls={listId} onClick={() => setOpened(!open)}>
          <Chevron size={16} stroke={1.8} aria-hidden />
          <span>New game for…</span>
        </PlainButton>
      )}
      <div id={listId} className="cast-picker__list" hidden={!open}>
        {open && fresh.map((person, index) => (
          <Line key={person.id} testId={`game-new-${person.id}`} first={!saved.length && index === 0} picture={portrait(person)}
            name={`New game for ${person.name}`} meta={person.keeps ? ['Their saved game is kept.'] : []}
            onPress={() => onChoose({ choice: choiceOf(person, { fresh: true }), words: `New game for ${person.name}` })} />
        ))}
      </div>
      {justPlay && (
        <Line testId="game-just-play" first={!saved.length && !fresh.length} name="Just play" meta={['Nothing is saved.']}
          picture={<span className="cast-row__picture"><IconDeviceGamepad2 className="cast-row__icon" size={20} stroke={1.6} aria-hidden /></span>}
          onPress={() => onChoose({ choice: choiceOf(null), words: 'Just play: nothing is saved' })} />
      )}
    </div>
  );
}

export default GamePlayerChoice;
