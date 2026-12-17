/**
 * A fitness audio mix for tests and harnesses: local-only (no device id, so
 * no server or socket), the code declaration and the fitness defaults.
 * Moving a channel through the real controls changes the real store.
 */
import React from 'react';
import { MixProvider } from '../../../../../__capabilities/audio-mix/browser/public.js';
import { fitnessMixDeclaration, FITNESS_MIX_DEFAULTS } from './fitnessMixDeclaration.js';

export function FitnessTestMix({ children, defaults = FITNESS_MIX_DEFAULTS }) {
  return (
    <MixProvider app="fitness-test" declaration={fitnessMixDeclaration(null)} defaults={defaults} toast={false}>
      {children}
    </MixProvider>
  );
}
