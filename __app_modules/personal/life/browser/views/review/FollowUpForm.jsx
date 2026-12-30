import { useState } from 'react';
import { Button, Checkbox, Group, Radio, Stack, Text, Textarea } from '@mantine/core';
import { FOLLOW_UP_QUESTIONS, WORTH_IT } from "./reviewText.js";

/**
 * The three follow-up questions. They are answered in one sitting and saved
 * together; nothing here is saved as a draft. The form keeps what was typed
 * when a save fails.
 */
export function FollowUpForm({ onSubmit, busy = false, error = null }) {
  const [answers, setAnswers] = useState({ saw: '', affectedDay: '', worthIt: '', worthItNote: '' });
  const set = (changes) => setAnswers((current) => ({ ...current, ...changes }));
  const submit = () => {
    const note = answers.worthItNote.trim();
    onSubmit({
      ...(answers.saw.trim() && answers.specific ? { specific: answers.specific === 'specific' } : {}),
      ...(answers.repeat ? { repeat: true } : {}),
      saw: answers.saw.trim(), affectedDay: answers.affectedDay.trim(), worthIt: answers.worthIt,
      ...(note ? { worthItNote: note } : {}),
    });
  };
  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">These answers are saved together, once. They cannot be changed afterwards.</Text>
      <Textarea label={FOLLOW_UP_QUESTIONS.saw} rows={4} value={answers.saw}
        onChange={(event) => set({ saw: event.currentTarget.value })} />
      {answers.saw.trim() && (
        <Radio.Group label="How clear was that discovery? (optional)" value={answers.specific ?? ''}
          onChange={(specific) => set({ specific })}>
          <Group mt="xs">
            <Radio value="specific" label="I can name a specific insight" />
            <Radio value="unclear" label="Still unclear" />
          </Group>
        </Radio.Group>
      )}
      <Textarea label={FOLLOW_UP_QUESTIONS.affectedDay} rows={4} value={answers.affectedDay}
        onChange={(event) => set({ affectedDay: event.currentTarget.value })} />
      <Radio.Group label={FOLLOW_UP_QUESTIONS.worthIt} value={answers.worthIt} onChange={(worthIt) => set({ worthIt })}>
        <Group mt="xs">
          {WORTH_IT.map((option) => <Radio key={option.value} value={option.value} label={option.label} />)}
        </Group>
      </Radio.Group>
      <Textarea label="Anything to add about that (optional)" description="You can include how much time the review took." rows={2} value={answers.worthItNote}
        onChange={(event) => set({ worthItNote: event.currentTarget.value })} />
      <Checkbox label="I tried a different question after an inconclusive first review"
        checked={Boolean(answers.repeat)} onChange={event => set({ repeat: event.currentTarget.checked })} />
      {error && <Text role="alert" size="sm" c="var(--ds-danger)">{error}</Text>}
      <Group><Button disabled={busy || !answers.worthIt} onClick={submit}>Save follow-up</Button></Group>
    </Stack>
  );
}
