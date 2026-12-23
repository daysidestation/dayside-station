import React from 'react';
import { Text } from '@mantine/core';

/** True when the server said this household has no Fitness settings yet. */
export const isFitnessNotSetUp = (error) => error?.status === 404 && error?.body?.code === 'FITNESS_NOT_SET_UP';

/** Shown in place of the app until the household has Fitness settings. */
export function FitnessNotSetUp() {
  return (
    <div role="status" style={{ padding: '2rem', textAlign: 'center' }}>
      <Text size="lg" fw={700}>Fitness is not set up yet</Text>
      <Text size="sm">Add your people, equipment and heart rate zones under Admin, then come back here.</Text>
    </div>
  );
}
