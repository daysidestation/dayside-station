import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { Stack, Paper, Text, Group, Badge, Textarea } from '@mantine/core';
import { driftStatusColor, goalStateColor, ruleEffectivenessColor } from "../../theme/semantics.js";
import { GoalProgressBar } from "../../widgets/GoalProgressBar.jsx";

export function CycleRetro({ step, content, responses, setResponse }) {
  const { enabled } = useLifeFeatures();
  if (step === 0) {
    // Progress overview
    return (
      <Stack gap="md">
        <Text size="sm" fw={500}>{enabled('goals') ? 'Goal Progress This Cycle' : 'What changed this cycle?'}</Text>
        {enabled('goals') && !content?.goalProgress?.length &&
          <Text size="sm" c="dimmed">No goal updates this cycle. Continue to reflect on what worked.</Text>}
        {enabled('goals') && (content?.goalProgress || []).map(g => (
          <Paper key={g.id} p="xs" withBorder>
            <Group justify="space-between" mb={4}>
              <Text size="sm">{g.name}</Text>
              <Badge size="xs" color={goalStateColor(g.state)}>{g.state}</Badge>
            </Group>
            <GoalProgressBar name={g.name} state={g.state} progress={g.progress || 0} showName={false} />
          </Paper>
        ))}

        {enabled('values') && content?.valueDrift?.length > 0 && (
          <>
            <Text size="sm" fw={500} mt="sm">Value Alignment</Text>
            <Group gap="xs">
              {content.valueDrift.map(v => (
                <Badge key={v.id} variant="light" color={driftStatusColor(v.alignment_state)}>
                  {v.name}: {v.alignment_state}
                </Badge>
              ))}
            </Group>
          </>
        )}
      </Stack>
    );
  }

  if (step === 1) {
    // Reflection
    return (
      <Stack gap="md">
        <Textarea
          label="What worked well this cycle?"
          value={responses.wins || ''}
          onChange={(e) => setResponse('wins', e.currentTarget.value)}
          autosize
          minRows={2}
        />

        <Textarea
          label="What would you do differently?"
          value={responses.improvements || ''}
          onChange={(e) => setResponse('improvements', e.currentTarget.value)}
          autosize
          minRows={2}
        />

        {enabled('beliefs') && <Text size="sm" fw={500}>Any beliefs to update?</Text>}
        {enabled('beliefs') && (content?.beliefEvidence || []).map(b => (
          <Group key={b.id} gap="xs">
            <Badge size="xs">{b.state}</Badge>
            <Text size="xs">
              {b.if ? `If ${b.if}${b.then ? `; then ${b.then}` : ''}` : b.id}: {Math.round((b.confidence || 0) * 100)}%
            </Text>
          </Group>
        ))}
      </Stack>
    );
  }

  // Next cycle planning
  return (
    <Stack gap="md">
      <Textarea
        label="Focus for next cycle"
        placeholder="What's the priority for the next cycle?"
        value={responses.nextFocus || ''}
        onChange={(e) => setResponse('nextFocus', e.currentTarget.value)}
        autosize
        minRows={2}
      />

      {enabled('qualities') && content?.ruleEffectiveness?.length > 0 && (
        <>
          <Text size="sm" fw={500}>Rule Effectiveness</Text>
          {content.ruleEffectiveness.map((r, i) => (
            <Group key={i} gap="xs">
              <Badge size="xs" color={ruleEffectivenessColor(r.effectiveness)}>
                {r.effectiveness || 'untested'}
              </Badge>
              <Text size="xs">{r.trigger} → {r.action}</Text>
            </Group>
          ))}
        </>
      )}
    </Stack>
  );
}
