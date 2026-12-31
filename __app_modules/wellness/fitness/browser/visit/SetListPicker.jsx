import { useState } from 'react';
import { IconPlus } from '@tabler/icons-react';
import { Button } from '@/lib/ui';
import { parsePlan } from '../../shared/setList.mjs';

/** Takes a set list written as one exercise on each line. */
export function SetListPicker({ onPick }) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState(false);
  const add = event => {
    event.preventDefault();
    const plan = parsePlan(text);
    setProblem(!plan);
    if (!plan) return;
    onPick({ id: 'sets:' + crypto.randomUUID(), title: plan.map(row => row.name).join(', ').slice(0, 120),
      from: plan.map(row => `${row.sets}×${row.reps}`).join(', '), data: plan });
    setText('');
  };
  return <form onSubmit={add}>
    <textarea className="ds-input" aria-label="Set list, one exercise on each line" placeholder={'Squat 3x10\nRow 3x12'} value={text} onChange={event => setText(event.target.value)} />
    {problem && <p role="alert">Write one exercise on each line, such as Squat 3x10.</p>}
    <Button type="submit" density="compact" variant="secondary"><IconPlus aria-hidden="true" size={18} /> Add set list</Button>
  </form>;
}
