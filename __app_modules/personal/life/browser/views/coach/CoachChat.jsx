import { useContext, useState } from 'react';
import { AgentChatSurface } from '../../../../../../__capabilities/agent-runtime/browser/chat.mjs';
import { Button, Select } from '@/lib/ui';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { LifeUserContext } from '../../hooks/useLifeUser.js';
import './CoachChat.scss';

const topics = [
  { id: 'goals', label: 'Goals', title: 'What’s on your mind?', prompts: [
    'Which goal needs my attention this week?',
    'Help me break a goal into small steps',
    'What could I put on hold to make room for this goal?',
  ] },
  { id: 'values', label: 'Values', title: 'What matters most?', prompts: [
    'Is my time going to what I value?',
    'Help me weigh two priorities that pull in different directions',
    'How could one of my values shape an ordinary Tuesday?',
  ] },
  { id: 'beliefs', label: 'Beliefs', title: 'What are you assuming?', prompts: [
    'Help me turn an assumption into a question I can test',
    'What evidence would change my mind?',
    'What else might explain a pattern I’ve noticed?',
  ] },
  { id: 'practices', label: 'Routines', title: 'What would make it easier?', prompts: [
    'Help me restart a routine after a break',
    'How could I make a habit work on my busiest day?',
    'What could remind me to start without adding another alert?',
  ] },
  { id: 'journal', label: 'Writing', title: 'Where do you want to begin?', prompts: [
    'Ask me one question at a time about my day',
    'Help me describe a moment I want to remember',
    'Give me a writing prompt about someone I miss',
  ] },
  { id: 'coach', label: 'Decisions', title: 'What’s on your mind?', prompts: [
    'Help me name the decision I’m putting off',
    'What is the smallest step I can take today?',
    'Help me think through a difficult conversation',
  ] },
];

export default function CoachChat({ userId }) {
  const { enabled } = useLifeFeatures();
  const member = useContext(LifeUserContext);
  const [chosen, setChosen] = useState(null);
  const available = topics.filter(topic => topic.id === 'coach' || enabled(topic.id));
  const current = available.find(topic => topic.id === chosen) ?? available[0];

  // Choosing a subject only changes the suggestions. Keep the same composer and thread.
  return (
    <div className="life-ask">
      <aside className="life-ask-subjects" aria-label="Coaching topics">
        <h2>Ask</h2>
        {member?.displayName && <p>Planning with {member.displayName}</p>}
        {available.length > 1 && <>
          <label>Topic
            <Select density="compact" value={current.id} onChange={event => setChosen(event.currentTarget.value)}>
              {available.map(topic => <option key={topic.id} value={topic.id}>{topic.label}</option>)}
            </Select>
          </label>
          <div>{available.map(topic => (
            <Button variant={topic.id === current.id ? "secondary" : "plain"} density="compact" key={topic.id} aria-pressed={topic.id === current.id}
              onClick={() => setChosen(topic.id)}>{topic.label}</Button>
          ))}</div>
        </>}
      </aside>
      <AgentChatSurface
        agentId="lifeplan-guide"
        userId={userId || 'default'}
        starterIntro={current.title}
        starterPrompts={current.prompts}
        style={{ height: '100%' }}
      />
    </div>
  );
}
