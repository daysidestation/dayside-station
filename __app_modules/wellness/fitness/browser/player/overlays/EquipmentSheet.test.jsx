import React from 'react';
import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const state = vi.hoisted(() => ({ context: null }));
vi.mock('../../context/FitnessContext.jsx', () => ({ useFitnessContext: () => state.context }));
vi.mock('@/lib/logging/Logger.js', () => {
  const noop = () => {};
  const logger = { child: () => logger, debug: noop, info: noop, warn: noop, error: noop, sampled: noop };
  return { default: () => logger };
});

import EquipmentSheet from './EquipmentSheet.jsx';

it('lists every machine, and puts somebody on one that sends nothing', () => {
  const riders = { tricycle: 'rider_a' };
  const onClose = vi.fn();
  state.context = {
    equipment: [{ id: 'tricycle', name: 'Tricycle' }, { id: 'bar', name: 'Pull-up Bar' }, { name: 'no id' }],
    usersConfigRaw: { primary: [{ id: 'rider_a', name: 'Rider A' }, { id: 'rider_b', name: 'Rider B' }] },
    fitnessSessionInstance: { getEquipmentRider: (id) => riders[id] || null },
    assignEquipmentUser: vi.fn((id, who) => { riders[id] = who; }),
  };
  render(<EquipmentSheet onClose={onClose} />);
  expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['✕', 'TricycleRider A', 'Pull-up BarNobody']);

  fireEvent.click(screen.getByRole('button', { name: /Pull-up Bar/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Rider B' }));
  expect(state.context.assignEquipmentUser).toHaveBeenCalledExactlyOnceWith('bar', 'rider_b');
  expect(screen.getByRole('button', { name: /Pull-up Bar.*Rider B/ })).toBeTruthy();

  // Escape closes the picker first, then the list.
  fireEvent.click(screen.getByRole('button', { name: /Tricycle/ }));
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledOnce();
});
