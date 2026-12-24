import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

let context;
const still = { connected: true, vibrationState: {}, pressureMatState: {} };
vi.mock("../../context/FitnessContext.jsx", () => ({ useFitnessContext: () => context }));
const { default: VibrationApp } = await import("./VibrationApp.jsx");

describe('vibration monitor before the first signal', () => {
  it('names the sensors it is waiting for', () => {
    context = { ...still, equipment: [
      { id: 'bag', name: 'Heavy Bag', sensor: { type: 'vibration' } }, { id: 'mat', type: 'step_mat' }, { id: 'bike', name: 'Bike', cadence: 1 },
    ] };
    render(<VibrationApp />);
    expect(screen.getByText('Waiting for the first signal from Heavy Bag, mat')).toBeTruthy();
  });

  it('says that none are set up', () => {
    context = { ...still, equipment: [{ id: 'bike', cadence: 1 }] };
    render(<VibrationApp />);
    expect(screen.getByText('No vibration or step sensors configured')).toBeTruthy();
  });
});
