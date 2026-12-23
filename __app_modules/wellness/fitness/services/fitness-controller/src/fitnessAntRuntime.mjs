import { ANTPlusManager } from './ant.mjs';

export function createFitnessAntReceiver({ mode, receiverControl, broadcast, logEvent, antHardware }) {
  if (mode !== undefined && mode !== 'exact') throw new Error('Unsupported ANT receiver mode');
  if (mode === 'exact' && !receiverControl) throw new Error('Exact ANT mode requires a private recording receiver');
  const exactInventory = mode === 'exact' ? receiverControl.readExactAntInventory() : undefined;
  return new ANTPlusManager(broadcast, {
    allowsHome: receiverControl?.allowsHome, homeAdmission: receiverControl?.homeAdmission,
    registerReceiver: receiverControl?.registerReceiver, projectRecordingSample: receiverControl?.projectRecordingSample,
    logEvent, exactInventory, antHardware,
  });
}
